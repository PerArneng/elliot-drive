use elliot_types::CameraMode;

/// Tracks camera mode state with rising-edge toggle semantics.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CameraController {
    mode: CameraMode,
    prev_toggle: bool,
}

impl CameraController {
    pub const fn new() -> Self {
        Self {
            mode: CameraMode::Cockpit,
            prev_toggle: false,
        }
    }

    pub const fn mode(&self) -> CameraMode {
        self.mode
    }

    /// Updates camera mode from the raw toggle button state.
    ///
    /// Flips between [`CameraMode::Cockpit`] and [`CameraMode::ThirdPerson`]
    /// only on a rising edge (`false` -> `true`), so holding the button does
    /// not flicker.
    pub fn step(&mut self, camera_toggle: bool) -> CameraMode {
        if camera_toggle && !self.prev_toggle {
            self.mode = match self.mode {
                CameraMode::Cockpit => CameraMode::ThirdPerson,
                CameraMode::ThirdPerson => CameraMode::Cockpit,
            };
        }
        self.prev_toggle = camera_toggle;
        self.mode
    }
}

impl Default for CameraController {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn starts_in_cockpit_mode() {
        let controller = CameraController::new();
        assert_eq!(controller.mode(), CameraMode::Cockpit);
        assert_eq!(CameraController::default().mode(), CameraMode::Cockpit);
    }

    #[test]
    fn toggles_only_on_rising_edge() {
        let mut controller = CameraController::new();

        // First press flips to ThirdPerson.
        assert_eq!(controller.step(true), CameraMode::ThirdPerson);
        // Holding stays in ThirdPerson without flickering.
        assert_eq!(controller.step(true), CameraMode::ThirdPerson);
        assert_eq!(controller.step(true), CameraMode::ThirdPerson);
        // Releasing stays in ThirdPerson.
        assert_eq!(controller.step(false), CameraMode::ThirdPerson);
        // Second press flips back to Cockpit.
        assert_eq!(controller.step(true), CameraMode::Cockpit);
        assert_eq!(controller.step(true), CameraMode::Cockpit);
        assert_eq!(controller.step(false), CameraMode::Cockpit);
    }

    #[test]
    fn repeated_false_inputs_keep_initial_mode() {
        let mut controller = CameraController::new();
        for _ in 0..10 {
            assert_eq!(controller.step(false), CameraMode::Cockpit);
        }
    }
}
