# Features

Domain modules. Each feature owns its components, data access and types. Shared
primitives stay in `src/components/`; cross-feature utilities in `src/lib/`.

- `territory/`: the Workspace and Overview. They show the Globe's team: `dataset.server.ts` reads the team in force
  (`globe/team-data.server.ts`: the area-mapping build with the newest saved team version) and `from-globe.server.ts`
  turns it into the territory dataset, so all three pages show the same places, outlines and people. `people.ts`
  counts people per place exactly as the Globe does and colours them with the Globe's scale (`globe/staffing.ts`).
  `dataset.server.ts` is server-only because it holds staff names, and is imported only by the two server pages; the
  Overview is a server component that sends only counts and place names. The map draws the Globe's validated outline
  file (`/geo/globe-boundaries.json`). Team changes are made on the Globe ("Make a team change"), never here.
- `geo/`: name matching and crosswalk, geometry, OpenStreetMap linking, layer encoding, viewport maths.
  Pure modules shared by the data scripts, the app and the tests (relative imports with `.ts` extensions).
- `allocation/`: the change-log reducer the territory model is built on (no browser storage: the Workspace no longer
  keeps its own changes).
- `territory-allocation/`: allocation workflows beyond the local prototype (planned)
- `analytics/`: analytics views and Power BI embedding (planned)
