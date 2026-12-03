# Print-prep checklist

Copy this list for each print. Tick each box as you go: `[x]`.

Project name: ____________________  Date: __________  Printer: ____________________

## 1. Before slicing

- [ ] The model file is STL or 3MF and opens without errors.
- [ ] The SoCleanSocial print-file check says **Geometry looks OK** (watertight, no open or non-manifold edges).
- [ ] The units are right: the size in millimetres matches what you expect (a common mistake is a model exported in inches or metres).
- [ ] The model fits your bed as it is, or you know which way to rotate it.
- [ ] Thin walls are at least 2 times your nozzle width (0.8 mm for a 0.4 mm nozzle).
- [ ] You know the licence of the design and that it allows what you plan to do with the print.

## 2. In the slicer

- [ ] Orientation: the largest flat face is on the bed, or you chose an orientation for strength along the direction of load.
- [ ] Overhangs steeper than about 45 degrees have supports, or you redesigned them away.
- [ ] Material profile matches the spool (PLA, PETG, TPU and so on), including nozzle and bed temperatures from the spool label.
- [ ] Layer height suits the job: 0.2 mm for most parts, 0.12 mm for fine detail.
- [ ] Wall count and infill suit the job. More walls usually add more strength than more infill.
- [ ] First layer: brim or skirt set if the part is small or tall and thin.
- [ ] Preview the sliced layers from the bottom to the top. Look for gaps, floating islands and missing details.
- [ ] Note the estimated time and filament weight in the planner.

## 3. Before you press print

- [ ] The bed is clean (wipe with isopropyl alcohol if the plate type allows it).
- [ ] The filament is dry. PETG, TPU and nylon pick up moisture fast.
- [ ] The nozzle is clean and the first layer height is calibrated.
- [ ] The printer is in a ventilated space and not left unattended for the first layers.

## 4. After the print

- [ ] Let the bed cool before removing the part.
- [ ] Remove supports with care. Wear eye protection when snapping supports.
- [ ] Check the dimensions that matter with calipers and note the result.
- [ ] Log the outcome (success, partial, failed) and the cause in the planner.

## Common failures and first fixes

| What you see | Try first |
|---|---|
| Part lifts at the corners (warping) | Clean the bed, add a brim, raise the bed temperature a little, block drafts |
| Spaghetti mess mid-print | Add supports for overhangs, check the part did not detach from the bed |
| Stringing between parts | Dry the filament, lower the nozzle temperature 5 °C at a time, check retraction |
| Gaps in walls | Check the print-file report for open edges, then repair the model and re-slice |
| Layers shifted sideways | Check belts and that nothing blocks the print head; slow the travel speed |
| Weak layers that split | Raise the nozzle temperature a little, print slower, add walls |

This checklist is general guidance, not a guarantee of a successful print, and not for medical, assistive or safety-critical parts.
