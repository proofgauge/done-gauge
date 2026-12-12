# Security policy

## Reporting a problem

Please do not open a public issue for a security problem. Use GitHub's private vulnerability reporting on this repository ("Security" tab, "Report a vulnerability") if it is available. If it is not, open an issue that only asks for a private contact, without details.

Include the done-gauge version, your operating system, the command you ran and the steps to reproduce. **Never attach a real session log**: logs can contain API keys, file paths and private code. Build a small example with fake values instead.

## Scope

- done-gauge only reads files you give it and writes reports where you tell it. It makes no network requests.
- Masking secrets in output is a safety net, not a guarantee. If a secret format is not masked, please report the format (with a fake value).
