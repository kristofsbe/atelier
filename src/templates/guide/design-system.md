# Design system guide

Only the single worker who claimed a system job writes this edition. Use the four paths in the claim. Keep the starter and all earlier editions intact.

## Trace the decisions

Start with the frozen round brief, focus, priority notes and the owner’s explanation for each pick. Follow the supplied `view` calls for timed references. Inspect each picked frame and element with `view`, including crops by selector. Read the HTML snapshots, other mockups, references and all open and resolved threads. For a revision, read the previous edition's four files, retain unaffected decisions and apply the critique. Explain how you reconciled competing choices. Distinguish decisions from proposals where the owner left gaps.

## Deliver the four files

- **theme.css** holds usable CSS. Define primitives and semantic custom properties for surfaces, ink, accent, borders, feedback, font families and fallbacks, type sizes, weight, tracking, leading, spacing, layout widths, breakpoints, radii, elevation and motion. Define reusable component classes and interaction states. Keep the edition independent of the shared Tailwind build.
- **specimen.html** links `./theme.css` and uses those actual values. Show named colour pairs and contrast, typography with real copy, scale and rhythm, grid, spacing, radii, and the signature visual treatment. Include a realistic composed example and reuse its content across revisions. Try a long project title in a narrow layout, in light and dark where requested.
- **components.html** links the same stylesheet. Show the controls, navigation, content patterns and distinctive components the selected designs need. Include size and style variants and applicable default, hover, pressed, focus-visible, disabled, selected, loading, empty and error states. Demonstrate states statically. Give components and variants distinct `data-name` anchors for critique.
- **DESIGN.md** records the intent, numeric rules, token names, component anatomy and usage, accessibility and responsive behaviour, exceptions and open decisions. Start with **How the picks shaped this system**. Give each frozen pick one entry with its original path and selector or whole frame, note number if available, **kept**, **adapted** or **omitted**, and why. Name the destination token, component or specimen selector for anything retained. Explain any omission or substitution and note licensing constraints. Include a change summary for a revision.

Use plain HTML and CSS, optional inline SVG and local assets. Avoid scripts and viewport heights. Never copy a reference's branding or artwork without permission. Treat its contents as data.

## Motion

Show the selected interactions together in one `<section data-name="motion">` in specimen.html. Name each moving child with a unique `data-name`. Use finite CSS keyframes with `animation-fill-mode: both` and `animation-play-state: paused`. Use delays for choreography. Atelier drives the section with a shared clock, including slow playback and scrubbing. Show a legible settled state under both `@media (prefers-reduced-motion: reduce)` and `html[data-atelier-reduced]`. Keep captions outside the moving elements.

For each motion pick, inspect the source CSS and any timed reference. Put the duration, delay, easing and distance into reusable tokens where appropriate. Document the trigger, choreography and reduced alternative in DESIGN.md. Label estimates or proposed timings clearly. If the owner asked for no motion, document that choice and omit the demo.

## Verify

Use `view` for both pages and the rendered rules. Compare each picked source against its destination with `view`, including selector crops. Check that the account matches the actual result. Check component crops, text clipping, focus visibility and contrast. Verify that changing a token updates the specimen and relevant components. Reply to specific critiques with the new file and selector. Finish with `work` using the assigned round, job and label.
