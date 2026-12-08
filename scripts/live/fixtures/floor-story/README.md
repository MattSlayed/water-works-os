# Floor story perception artefacts (synthetic)

All four artefacts are synthetic. None is a real recording, photo, job card or drawing from a plant, and none holds a
real person's voice, handwriting or name. Track F of the live harness (`scripts/live/run.mjs --tracks F`) reads them
through Gemini under the meter; `F_ARTEFACTS` in `scripts/live/scenarios.mjs` holds what each one says.

| File | What it is | How it was made |
|---|---|---|
| `voice-note.wav` | The millwright's line from the spec story (16 kHz mono, about 9 s): "At H L P B. Soft foot again on B, shimmed the drive end 0.2 millimetres, check the base bolts after a start." | Windows System.Speech (`Add-Type -AssemblyName System.Speech`), voice "Microsoft David Desktop". No en-ZA voice is installed on the build machine, so the words are South African English and the accent is the en-US voice's. A real recording comes later. |
| `gauge-photo.png` | A discharge pressure gauge on HLP-B, 0 to 10 bar, reading 4.2 bar. | Drawn as `gauge-photo.svg`, screenshotted with the Playwright MCP. |
| `job-card.png` | A handwritten job card for WO-26043 on HLP-B: soft foot at the drive end, shimmed 0.20 mm, vibration 4.1 mm/s after a start, check the base bolts. | Drawn as `job-card.svg` in a handwriting font (Ink Free), screenshotted with the Playwright MCP. |
| `pid-snippet.png` | Sheet RB-PID-08 rev A (high-lift pumping): pump house 20UMC01, HLP-A to HLP-E, flow instrument 20CF01. | Cut from the synthetic drawing set: `sheetSvg` (src/drawings/sheet.mjs) over `packages/packs/water/data/drawings/RB-PID-08_A.xml`, saved as `pid-snippet.svg`, screenshotted with the Playwright MCP. |

To remake an image, serve this folder over loopback HTTP (the Playwright MCP blocks `file:`), open the SVG at its own
size (gauge 600x720, job card 800x900, P&ID 560x330) and screenshot the viewport to the PNG.
