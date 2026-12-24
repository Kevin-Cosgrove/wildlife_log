# pwa-app-shell Specification

## Purpose

Defines the mobile-first installable Progressive Web App shell, Coastal Field-Dex visual design system, authenticated navigation structure, and outdoor-readable sign-in interface.

## Requirements

### Requirement: Installable mobile-first Progressive Web App
The frontend application SHALL include a valid Web App Manifest, mobile viewport configuration, and home-screen icons so users can install the app on iOS and Android devices in standalone display mode.

#### Scenario: User installs app to mobile home screen
- **WHEN** a user opens the deployed web URL in a mobile browser and selects "Add to Home Screen"
- **THEN** the app installs with its configured name, Coastal Field-Dex theme color, and app icon, and launches without browser chrome

### Requirement: Coastal Field-Dex high-contrast visual theme
The application shell SHALL establish a high-contrast Coastal Field-Dex visual palette (ocean blues, mangrove greens, crisp surface contrast, and legible typography sized for mobile touch targets) readable in bright outdoor daylight.

#### Scenario: Outdoor mobile readability and touch targets
- **WHEN** the application is rendered on a 375px-wide mobile screen
- **THEN** primary interactive controls meet minimum 44x44px touch targets and text maintains WCAG AA contrast against card and navigation surfaces

### Requirement: Authentication gate and in-app login experience
Unauthenticated visitors SHALL be presented with a clean in-app email-and-password sign-in screen compatible with mobile browser password autofill, plus an inline password-update screen when prompted for a first-login temporary password change.

#### Scenario: Unauthenticated visitor opens app
- **WHEN** a user without an active session opens any route in the app
- **THEN** the app displays the sign-in form with standard email/password autofill attributes and hides authenticated application views

#### Scenario: Authenticated user enters app shell
- **WHEN** sign-in succeeds and session verification passes
- **THEN** the app displays the persistent mobile navigation shell (Dex, Log Sighting action placeholder, Map placeholder, and Account/Sign-out controls)
