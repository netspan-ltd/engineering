# Compatibility

Nothing is supported yet: nothing is published in E02.

The exact development toolchain pins are Node 26.15.1, npm 11.21.3 and pnpm 12.31.0.
The authoritative development instructions and pins are in `.planning/RUNBOOK.md`.

The intended published consumer compatibility tiers are Node 26 PRIMARY, Node 24 SUPPORTED,
and Node 22 TRANSITIONAL. Astro's floor is Node 22.23.4, arriving in E04.
These tiers are targets for validation, not current support guarantees.

The declared toolchain floors typescript `>=5.9.3 <6.1.0`, eslint `^10.17.0`, and prettier
`~3.10.3` are claims to be tested in E03/E05, not support guarantees.

No consumer-facing compatibility check hardcodes Node 26 or the local nvm/workstation PATH
(`$HOME/.nvm/.../v26.15.1`); those are development-only conveniences. Consumer engines and range
checks are written against consumer ranges, not the development pin (B05).
