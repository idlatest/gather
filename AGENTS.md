# Repository Guidelines

This workspace has no application code, build configuration, test suite, or Git history yet. Use the conventions below as starting points. Update this guide when the project adopts a framework or toolchain.

## Project Structure

Follow the chosen framework’s directory layout. If it leaves the layout open, place application code in `src/`, automated tests in `tests/`, and static files in `assets/`. Group related files by feature. Create directories only when they have content.

## Development and Build Commands

No install, run, build, or test commands are configured. When adding the first runnable component, document the required runtime version and exact commands in `README.md`. Verify that a contributor can follow them from a clean checkout. Include any required environment variables in `.env.example` using placeholder values.

## Coding Style and Naming

Use the language’s standard formatter and indentation rules. For Markdown and YAML, use spaces and indent nested content by two spaces. Choose descriptive names that reflect each module’s purpose. When introducing a formatter or linter, commit its configuration and document how to run it.

## Testing Guidelines

No test framework or coverage threshold is configured. Add tests alongside new behavior and include a regression case for each bug fix. If using a separate test tree, mirror the source path. For example, a Python module at `src/events/calendar.py` would have tests in `tests/events/test_calendar.py`.

## Commits and Pull Requests

Until a commit convention is established, use short imperative subjects such as `Add local setup instructions`. Keep each commit focused on one change.

In each pull request, explain the change and its purpose, link relevant issues, and list the checks you ran. Include screenshots for visible changes. If automated tests are unavailable, describe how to verify the result manually.
