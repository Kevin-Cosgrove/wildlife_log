# Spec Delta

## ADDED Requirements

### Requirement: Configurable external AI model selection
The infrastructure SHALL configure the external Gemini AI model identifier for all AI-enabled backend functions via a `GEMINI_MODEL` environment variable backed by an optional `gemini_model` infrastructure variable defaulting to `gemini-3.8-flash`, and CI/CD workflows SHALL forward an optional `GEMINI_MODEL` repository variable when set.

#### Scenario: Deploying with default AI model configuration
- **WHEN** the main infrastructure stack is planned or applied without explicitly setting `gemini_model` (or GitHub repository variable `GEMINI_MODEL`)
- **THEN** the wildlife identification and sightings Lambda functions are configured with `GEMINI_MODEL` set to `gemini-3.8-flash`

#### Scenario: Overriding the AI model without code changes
- **WHEN** an operator sets `gemini_model` in Terraform variables or sets the optional `GEMINI_MODEL` GitHub repository variable and deploys
- **THEN** CI/CD forwards the override to Terraform and updates the `GEMINI_MODEL` environment variable on the AI-enabled Lambda functions without requiring backend source changes
