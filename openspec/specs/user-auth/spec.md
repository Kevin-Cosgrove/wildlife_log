# user-auth Specification

## Purpose

Defines invite-only email-and-password user authentication, first-login temporary password completion, JWT-protected API access, and administrator user invitation tooling so each user maintains an isolated Wildlife Dex account.

## Requirements

### Requirement: Invite-only user pool without self-registration
The authentication system SHALL disable public self-signup and restrict account creation exclusively to administrator-initiated invitations using email address as the login identifier.

#### Scenario: Uninvited user attempts to register
- **WHEN** an external client invokes self-registration against the authentication service
- **THEN** the service rejects the request and no user account is created

### Requirement: Administrator user invitation CLI
The project SHALL provide an administrator command-line script that creates a new invited user account by email address and triggers delivery of a temporary sign-in credential.

#### Scenario: Admin invites a family member
- **WHEN** an administrator runs the invite script with a valid email address and environment configuration
- **THEN** the account is created in the invite-only user pool and the user receives an email containing a temporary password

#### Scenario: Admin attempts to invite an existing email
- **WHEN** an administrator runs the invite script for an email address that already exists
- **THEN** the script reports a clear error without overwriting or resetting the existing user's credentials

### Requirement: Email and password sign-in with first-login password setup
The authentication flow SHALL allow invited users to sign in with email and password, prompt users holding a temporary password to choose a permanent password meeting complexity policy, and issue renewable session tokens.

#### Scenario: First-time sign-in with temporary password
- **WHEN** an invited user submits their email and temporary password for the first time
- **THEN** the system requires setting a new permanent password before completing sign-in and establishing an authenticated session

#### Scenario: Returning user signs in
- **WHEN** an active user submits valid email and password credentials
- **THEN** the system authenticates the user and establishes a session with a valid JWT access/ID token

#### Scenario: Invalid credentials submitted
- **WHEN** a user submits an incorrect password or unknown email
- **THEN** the system rejects the sign-in attempt with a generic authentication error message

### Requirement: JWT-authenticated API endpoints
Every application API endpoint SHALL require a valid bearer JWT issued by the project's user pool and derive the acting `user_id` exclusively from verified token claims rather than client-supplied request parameters.

#### Scenario: Unauthenticated API request
- **WHEN** a client calls an application endpoint such as `GET /me` without an `Authorization` bearer token or with an expired/invalid token
- **THEN** the API gateway rejects the request with HTTP 401 before invoking backend logic

#### Scenario: Authenticated session check
- **WHEN** an authenticated user calls `GET /me` with a valid bearer token
- **THEN** the API returns HTTP 200 with the verified `user_id` and `email` extracted from the JWT claims

### Requirement: User sign-out clears local session
The system SHALL allow signed-in users to sign out, clearing stored authentication tokens from the client and returning the user to the sign-in screen.

#### Scenario: User signs out on mobile device
- **WHEN** an authenticated user selects Sign Out
- **THEN** stored client tokens are cleared and protected views become inaccessible until signing in again
