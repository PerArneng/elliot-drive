use elliot_types::DriveGear;

/// Tuning parameters for digital paddle smoothing and automatic brake-to-reverse.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PaddleConfig {
    /// Rate (units/s) at which throttle ramps up when driving/reversing.
    pub throttle_rise_rate: f32,
    /// Rate (units/s) at which throttle decays when released or braking.
    pub throttle_fall_rate: f32,
    /// Rate (units/s) at which brake ramps up when opposing motion.
    pub brake_rise_rate: f32,
    /// Rate (units/s) at which brake decays when released.
    pub brake_fall_rate: f32,
    /// Speed magnitude (m/s) at or below which the car counts as stopped.
    pub stop_speed_threshold: f32,
    /// Time (s) left paddle must stay held while stopped before entering reverse.
    pub reverse_hold_delay_secs: f32,
    /// Time (s) right paddle must stay held after braking reverse to a stop before driving forward.
    pub drive_hold_delay_secs: f32,
}

impl Default for PaddleConfig {
    fn default() -> Self {
        Self {
            throttle_rise_rate: 2.2,
            throttle_fall_rate: 3.5,
            brake_rise_rate: 3.2,
            brake_fall_rate: 4.5,
            stop_speed_threshold: 0.25,
            reverse_hold_delay_secs: 0.25,
            drive_hold_delay_secs: 0.15,
        }
    }
}

/// Smoothed pedal-free output produced by [`PaddleController`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PaddleOutput {
    /// Smoothed drive demand in `0.0..=1.0` for the active gear (`Drive` or `Reverse`).
    pub throttle: f32,
    /// Smoothed braking demand in `0.0..=1.0`.
    pub brake: f32,
    /// Active automatic gear state.
    pub gear: DriveGear,
}

impl Default for PaddleOutput {
    fn default() -> Self {
        Self {
            throttle: 0.0,
            brake: 0.0,
            gear: DriveGear::Stopped,
        }
    }
}

/// Converts digital right-paddle (gas) and left-paddle (brake/reverse) presses
/// into smooth throttle/brake curves with an automatic brake-to-reverse state machine.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PaddleController {
    config: PaddleConfig,
    throttle: f32,
    brake: f32,
    gear: DriveGear,
    hold_timer_secs: f32,
    braked_from_reverse: bool,
}

impl PaddleController {
    pub fn new(config: PaddleConfig) -> Self {
        Self {
            config,
            throttle: 0.0,
            brake: 0.0,
            gear: DriveGear::Stopped,
            hold_timer_secs: 0.0,
            braked_from_reverse: false,
        }
    }

    pub const fn output(&self) -> PaddleOutput {
        PaddleOutput {
            throttle: self.throttle,
            brake: self.brake,
            gear: self.gear,
        }
    }

    /// Advances the paddle ramp curves and gear state machine by `dt_secs`.
    pub fn step(
        &mut self,
        gas: bool,
        brake_reverse: bool,
        speed_mps: f32,
        dt_secs: f32,
    ) -> PaddleOutput {
        let dt = if dt_secs.is_finite() && dt_secs > 0.0 {
            dt_secs
        } else {
            return self.output();
        };
        let speed = if speed_mps.is_finite() {
            speed_mps
        } else {
            0.0
        };
        let stop_eps = self.config.stop_speed_threshold;
        let moving_forward = speed > stop_eps;
        let moving_reverse = speed < -stop_eps;
        let stopped = !moving_forward && !moving_reverse;

        let (target_throttle, target_brake) = match (gas, brake_reverse) {
            // Both paddles held: always brake gently to a stop.
            (true, true) => {
                self.hold_timer_secs = 0.0;
                self.braked_from_reverse = false;
                if stopped {
                    self.gear = DriveGear::Stopped;
                }
                (0.0, 1.0)
            }
            // Right paddle (gas) held alone.
            (true, false) => {
                if moving_reverse {
                    self.hold_timer_secs = 0.0;
                    self.braked_from_reverse = true;
                    self.gear = DriveGear::Reverse;
                    (0.0, 1.0)
                } else if stopped && self.braked_from_reverse {
                    self.hold_timer_secs += dt;
                    if self.hold_timer_secs >= self.config.drive_hold_delay_secs {
                        self.braked_from_reverse = false;
                        self.hold_timer_secs = 0.0;
                        self.gear = DriveGear::Drive;
                        (1.0, 0.0)
                    } else {
                        self.gear = DriveGear::Stopped;
                        (0.0, 1.0)
                    }
                } else {
                    self.hold_timer_secs = 0.0;
                    self.braked_from_reverse = false;
                    self.gear = DriveGear::Drive;
                    (1.0, 0.0)
                }
            }
            // Left paddle (brake / reverse) held alone.
            (false, true) => {
                self.braked_from_reverse = false;
                if moving_forward {
                    self.hold_timer_secs = 0.0;
                    self.gear = DriveGear::Drive;
                    (0.0, 1.0)
                } else if moving_reverse || self.gear == DriveGear::Reverse {
                    self.hold_timer_secs = 0.0;
                    self.gear = DriveGear::Reverse;
                    (1.0, 0.0)
                } else {
                    self.hold_timer_secs += dt;
                    if self.hold_timer_secs >= self.config.reverse_hold_delay_secs {
                        self.hold_timer_secs = 0.0;
                        self.gear = DriveGear::Reverse;
                        (1.0, 0.0)
                    } else {
                        self.gear = DriveGear::Stopped;
                        (0.0, 1.0)
                    }
                }
            }
            // Neither paddle held: coast smoothly.
            (false, false) => {
                self.hold_timer_secs = 0.0;
                if stopped {
                    self.gear = DriveGear::Stopped;
                    self.braked_from_reverse = false;
                } else if moving_forward {
                    self.gear = DriveGear::Drive;
                    self.braked_from_reverse = false;
                } else {
                    self.gear = DriveGear::Reverse;
                }
                (0.0, 0.0)
            }
        };

        self.throttle = ramp_towards(
            self.throttle,
            target_throttle,
            self.config.throttle_rise_rate,
            self.config.throttle_fall_rate,
            dt,
        );
        self.brake = ramp_towards(
            self.brake,
            target_brake,
            self.config.brake_rise_rate,
            self.config.brake_fall_rate,
            dt,
        );

        self.output()
    }
}

impl Default for PaddleController {
    fn default() -> Self {
        Self::new(PaddleConfig::default())
    }
}

fn ramp_towards(current: f32, target: f32, rise_rate: f32, fall_rate: f32, dt: f32) -> f32 {
    let next = if target > current {
        (current + rise_rate * dt).min(target)
    } else {
        (current - fall_rate * dt).max(target)
    };
    next.clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn throttle_ramps_smoothly_up_and_down() {
        let mut paddles = PaddleController::default();
        let dt = 1.0 / 60.0;

        let first = paddles.step(true, false, 0.0, dt);
        assert_eq!(first.gear, DriveGear::Drive);
        assert!(first.throttle > 0.0 && first.throttle < 0.2);
        assert_eq!(first.brake, 0.0);

        let mut last = first;
        for _ in 0..60 {
            last = paddles.step(true, false, 5.0, dt);
        }
        assert_eq!(last.throttle, 1.0);
        assert_eq!(last.brake, 0.0);

        let released = paddles.step(false, false, 5.0, dt);
        assert!(released.throttle < 1.0 && released.throttle > 0.8);
        assert_eq!(released.gear, DriveGear::Drive);

        for _ in 0..60 {
            last = paddles.step(false, false, 5.0, dt);
        }
        assert_eq!(last.throttle, 0.0);
    }

    #[test]
    fn forward_left_paddle_brakes_then_pauses_then_reverses() {
        let mut paddles = PaddleController::default();
        let dt = 1.0 / 60.0;

        // Moving forward: left paddle brakes.
        let braking = paddles.step(false, true, 10.0, dt);
        assert_eq!(braking.gear, DriveGear::Drive);
        assert_eq!(braking.throttle, 0.0);
        assert!(braking.brake > 0.0);

        // Once stopped, hold delay prevents immediate reverse jerk.
        for _ in 0..10 {
            let paused = paddles.step(false, true, 0.0, dt);
            assert_eq!(paused.gear, DriveGear::Stopped);
            assert_eq!(paused.throttle, 0.0);
            assert!(paused.brake > 0.0);
        }

        // After ~0.25s total hold at stop, enters Reverse smoothly.
        let mut out = paddles.output();
        for _ in 0..10 {
            out = paddles.step(false, true, 0.0, dt);
        }
        assert_eq!(out.gear, DriveGear::Reverse);
        assert!(out.throttle > 0.0);
        assert!(out.brake < 1.0);
    }

    #[test]
    fn reverse_right_paddle_brakes_then_enters_drive() {
        let mut paddles = PaddleController::default();
        let dt = 1.0 / 60.0;

        // Enter reverse first.
        for _ in 0..30 {
            paddles.step(false, true, 0.0, dt);
        }
        assert_eq!(paddles.output().gear, DriveGear::Reverse);

        // Press gas while moving backward -> brakes first.
        let braking = paddles.step(true, false, -5.0, dt);
        assert_eq!(braking.gear, DriveGear::Reverse);
        assert!(braking.brake > 0.0);

        // Stop briefly -> pauses briefly then enters Drive.
        let first_stopped = paddles.step(true, false, 0.0, dt);
        assert_eq!(first_stopped.gear, DriveGear::Stopped);

        let mut out = first_stopped;
        for _ in 0..20 {
            out = paddles.step(true, false, 0.0, dt);
        }
        assert_eq!(out.gear, DriveGear::Drive);
        assert!(out.throttle > 0.0);
    }

    #[test]
    fn both_paddles_held_always_brakes() {
        let mut paddles = PaddleController::default();
        let dt = 1.0 / 60.0;

        let out_fwd = paddles.step(true, true, 8.0, dt);
        assert_eq!(out_fwd.throttle, 0.0);
        assert!(out_fwd.brake > 0.0);

        let out_rev = paddles.step(true, true, -4.0, dt);
        assert_eq!(out_rev.throttle, 0.0);
        assert!(out_rev.brake > out_fwd.brake);

        let mut last = out_rev;
        for _ in 0..60 {
            last = paddles.step(true, true, 0.0, dt);
        }
        assert_eq!(last.gear, DriveGear::Stopped);
        assert_eq!(last.throttle, 0.0);
        assert_eq!(last.brake, 1.0);
    }

    #[test]
    fn bad_dt_and_non_finite_speed_are_handled_safely() {
        let mut paddles = PaddleController::default();
        let baseline = paddles.step(true, false, 0.0, 1.0 / 60.0);

        assert_eq!(paddles.step(false, true, 10.0, 0.0), baseline);
        assert_eq!(paddles.step(false, true, 10.0, -5.0), baseline);
        assert_eq!(paddles.step(false, true, 10.0, f32::NAN), baseline);
        assert_eq!(paddles.step(false, true, 10.0, f32::INFINITY), baseline);

        let with_nan_speed = paddles.step(true, false, f32::NAN, 1.0 / 60.0);
        assert!(with_nan_speed.throttle.is_finite());
        assert!(with_nan_speed.brake.is_finite());
        assert_eq!(with_nan_speed.gear, DriveGear::Drive);
    }
}
