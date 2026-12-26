# GameScript API provenance

The stable `game/openttd_directorate` package was implemented from this repository and official OpenTTD documentation and declarations only.

Pinned OpenTTD revision used for API recording: `308e75d74d5a0c9df88a7e9c254006c767e8d700`.

## Official references consulted

- `GSAdmin` declaration: https://github.com/OpenTTD/OpenTTD/blob/308e75d74d5a0c9df88a7e9c254006c767e8d700/src/script/api/script_admin.hpp
  - `GSAdmin.Send(table)` sends JSON-convertible tables. Responses are chunked at 512 characters to remain under the documented GameScript/Admin payload threshold after envelope overhead.
- `GSEventController` and `GSEventAdminPort`: https://github.com/OpenTTD/OpenTTD/blob/308e75d74d5a0c9df88a7e9c254006c767e8d700/src/script/api/script_event.hpp and https://github.com/OpenTTD/OpenTTD/blob/308e75d74d5a0c9df88a7e9c254006c767e8d700/src/script/api/script_event_types.hpp
  - Admin messages arrive as `GSEvent.ET_ADMIN_PORT`; the bridge polls with a per-tick bound and converts through `GSEventAdminPort.Convert`.
- `GSRail`: https://docs.openttd.org/gs-api/classGSRail
  - Used for legality checks, construction, connectivity readback, vehicle infrastructure, and bounded rollback.
- `GSTestMode`: https://docs.openttd.org/gs-api/classGSTestMode
  - Preflight executes the full proposed build program in test mode without intentional mutation.
- `GSCompanyMode`: https://docs.openttd.org/gs-api/classGSCompanyMode
  - Mutating and company-scoped queries always use an explicit company.
- `GSMap`: https://docs.openttd.org/gs-api/classGSMap
  - Tile coordinate transforms and map-bound checks derive from the official API.
- `GSController`: https://docs.openttd.org/gs-api/classGSController
  - Defines lifecycle, bounded polling, save, and load behavior.
- `GSInfo`: https://docs.openttd.org/gs-api/classGSInfo
  - Defines the loadable package identity and version metadata.
- GameScript manual: https://wiki.openttd.org/en/Manual/Game%20script
- Script introduction: https://wiki.openttd.org/en/Development/Script/Introduction

## Stable package contract

- Public package directory: `game/openttd_directorate`
- Display name: `OpenTTD Directorate`
- Short name: `DRCT`
- Public version: `4`
- Controller: `OpenTTDDirectorate`
- Info class: `OpenTTDDirectorateInfo`
- Internal `D4_*` and `DIRECTORATE_M4_*` symbols are retained to preserve the independently accepted kernel and save envelope.

## Implemented assumptions

- Requests are JSON-converted tables containing `request_id`, `op`, and `payload`.
- Responses contain explicit boolean `ok` and are returned in correlated chunks.
- Planning is bounded and rejects caller-provided tile/path lists.
- `apply` supports mutation-free preflight, journalled commit, and created-assets-only rollback.
- Commissioning configures orders and vehicles only after topology and ownership checks.
- Verification supports plan, operation, and route targets; economic success requires observed positive revenue.
- Save/load preserves plans, operation journal entries, routes, and replay semantics within explicit bounds.

## Truck commands

Called through the `execute` tool. They operate on roads, truck stops, and depots that already exist; they never build or remove infrastructure.

- `list_road_assets` (no params): the company's truck stations with supplied and accepted cargo, road depots, and a `road_network` number shared by assets that can reach one another.
- `launch_trucks` `{ launch_id, cargo_label, count, source_station_id?, destination_station_id?, depot_tile? }`: checks cargo and road connection, buys 1-20 trucks, sets full-load/unload orders, and starts them. Omitted stations are chosen only when exactly one fits; the depot defaults to the nearest connected one. Trucks go into the vehicle group `DRCT <launch_id>`, so repeating a `launch_id` returns the existing trucks instead of buying again. Use a new `launch_id` to add trucks. A company loan may be taken; `loan_added` reports it.
- `truck_status` `{ launch_id? }`: state, position, load, and profit of that launch, or of all the company's road vehicles. Warnings: `stopped`, `stopped_in_depot`, `crashed`, `queued_near_station`, and `not_moving` (no movement seen for 740 ticks across repeated status calls).

One-way roads are not considered by the connection check. Engine check: `tests/integration/truck-fleet-engine-gate.mjs`.

## Rail commands for player-built track

Also called through `execute`. The player lays the track; these add stations, a depot, and a train. The three building commands only report the site and cost unless `dry_run` is `false`.

- `build_station_on_track` `{ industry_id, cargo_label, role, platform_length?, dry_run? }`: finds straight track near the industry that covers it and supplies (`role: "source"`) or accepts (`"destination"`) the cargo, prefers a dead end, and places a one-platform station there. An existing station that already serves the industry is returned instead.
- `build_depot_on_track` `{ station_id, dry_run? }`: places a depot beside connected straight track, two tiles clear of curves and stations, so its exit is not a 90-degree turn. An existing connected depot is returned instead.
- `launch_train` `{ launch_id, cargo_label, source_station_id, destination_station_id, depot_tile, wagons?, dry_run? }`: checks that a train can get from depot to stations without a 90-degree turn, buys the strongest affordable engine and as many wagons as fit the platform, sets full-load/unload orders, and starts it. `launch_id` is idempotent, as for trucks.
- `train_status` `{ launch_id? }`: same report as `truck_status`.

Signals are not considered by the connection check, so use these for a line with a single train.
