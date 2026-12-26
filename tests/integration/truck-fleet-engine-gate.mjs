#!/usr/bin/env node
// Disposable real-engine check for list_road_assets, launch_trucks and truck_status.
// A fixture AI plays the player's part: it builds the road, truck stops and depot.
// Usage: OPENTTD_BIN=/path/to/openttd OPENTTD_OPENGFX_DIR=/dir/with/opengfx node tests/integration/truck-fleet-engine-gate.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, openSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AdminClient } from "../../dist/src/admin/client.js";
import { AdminOpenTtdGateway } from "../../dist/src/gateway/adminGateway.js";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const openttd = process.env.OPENTTD_BIN;
const openGfx = process.env.OPENTTD_OPENGFX_DIR;
if (!openttd || !openGfx) throw new Error("set OPENTTD_BIN and OPENTTD_OPENGFX_DIR");
const port = Number.parseInt(process.env.OPENTTD_TRUCK_GATE_PORT ?? "4104", 10);
const seed = process.env.OPENTTD_TRUCK_GATE_SEED ?? "42";
const fixture = mkdtempSync(join(tmpdir(), "openttd-truck-gate-"));
const logPath = join(fixture, "openttd.log");
const delay = (ms) => new Promise((done) => setTimeout(done, ms));

cpSync(join(repoRoot, "game/openttd_directorate"), join(fixture, "game/openttd_directorate"), { recursive: true });
cpSync(openGfx, join(fixture, "baseset/gfx"), { recursive: true });
mkdirSync(join(fixture, "ai/truck_fixture"), { recursive: true });
writeFileSync(join(fixture, "ai/truck_fixture/info.nut"), `class F extends AIInfo {
  function GetAuthor() { return "x"; } function GetName() { return "Truck Fixture"; }
  function GetDescription() { return "x"; } function GetVersion() { return 1; }
  function GetDate() { return "2026-12-26"; } function CreateInstance() { return "TruckFixture"; }
  function GetShortName() { return "TRFX"; } function GetAPIVersion() { return "15"; }
}
RegisterAI(F());
`);
writeFileSync(join(fixture, "ai/truck_fixture/main.nut"), `class TruckFixture extends AIController {
  function Start() {
    AICompany.SetLoanAmount(AICompany.GetMaxLoanAmount());
    AIRoad.SetCurrentRoadType(AIRoad.ROADTYPE_ROAD);
    local coal = null;
    local cargoes = AICargoList();
    for (local c = cargoes.Begin(); !cargoes.IsEnd(); c = cargoes.Next()) if (AICargo.GetCargoLabel(c) == "COAL") coal = c;
    local pairs = [];
    local mines = AIIndustryList_CargoProducing(coal);
    local plants = AIIndustryList_CargoAccepting(coal);
    foreach (m, mv in mines) foreach (p, pv in plants) {
      local d = AIMap.DistanceManhattan(AIIndustry.GetLocation(m), AIIndustry.GetLocation(p));
      if (d >= 15 && d <= 70) pairs.append([d, m, p]);
    }
    pairs.sort(function(a, b) { return a[0] - b[0]; });
    AILog.Info("fixture pairs=" + pairs.len());
    foreach (pair in pairs) if (this.Connect(coal, pair[1], pair[2])) break;
    while (true) this.Sleep(100);
  }
  /* Sites whose road runs along X with one spare road tile on both sides. */
  function Sites(industry, cargo, accept) {
    local out = [];
    local at = AIIndustry.GetLocation(industry);
    for (local dx = -4; dx <= 7; dx++) for (local dy = -4; dy <= 7; dy++) {
      local t = at + AIMap.GetTileIndex(dx, dy);
      if (!AIMap.IsValidTile(t) || !AITile.IsBuildableRectangle(t - 1, 3, 1)) continue;
      if (AITile.GetSlope(t) != AITile.SLOPE_FLAT) continue;
      local v = accept ? AITile.GetCargoAcceptance(t, cargo, 1, 1, 3) : AITile.GetCargoProduction(t, cargo, 1, 1, 3);
      if (v >= (accept ? 8 : 1)) out.append(t);
    }
    /* Spread the attempts around the industry instead of retrying neighbours. */
    local spread = [];
    local step = out.len() / 6 + 1;
    for (local i = 0; i < out.len(); i += step) spread.append(out[i]);
    return spread;
  }
  function Road(a, b) { return a == b || AIRoad.BuildRoad(a, b) || AIError.GetLastError() == AIError.ERR_ALREADY_BUILT; }
  function Connect(coal, mine, plant) {
    local failed = "no sites";
    foreach (s in this.Sites(mine, coal, false)) foreach (d in this.Sites(plant, coal, true)) {
      local e = AIMap.GetTileX(d) > AIMap.GetTileX(s) ? 1 : -1;
      local corner = AIMap.GetTileIndex(AIMap.GetTileX(d) - 1 * e, AIMap.GetTileY(s));
      if (abs(AIMap.GetTileX(d) - AIMap.GetTileX(s)) < 6) continue;
      { local test = AITestMode();
        if (!this.Road(s - e, corner) || !this.Road(corner, d - e) || !this.Road(d - e, d + e)) { failed = AIError.GetLastErrorString(); continue; } }
      if (!this.Road(s - e, corner) || !this.Road(corner, d - e) || !this.Road(d - e, d + e)) continue;
      if (!AIRoad.BuildDriveThroughRoadStation(s, s + 1, AIRoad.ROADVEHTYPE_TRUCK, AIStation.STATION_NEW)) continue;
      if (!AIRoad.BuildDriveThroughRoadStation(d, d + 1, AIRoad.ROADVEHTYPE_TRUCK, AIStation.STATION_NEW)) continue;
      for (local i = 2; i < 6; i++) foreach (side in [AIMap.GetMapSizeX(), -AIMap.GetMapSizeX()]) {
        local front = s + e * i;
        if (AIRoad.BuildRoadDepot(front + side, front) && AIRoad.BuildRoad(front + side, front)) {
          this.Island();
          AILog.Info("fixture ready");
          return true;
        }
      }
      failed = "depot";
    }
    AILog.Info("fixture pair failed: " + failed);
    return false;
  }
  /* A depot without any road to the stations. */
  function Island() {
    for (local x = 10; x < 110; x += 7) for (local y = 10; y < 110; y += 7) {
      local t = AIMap.GetTileIndex(x, y);
      if (AITile.IsBuildableRectangle(t - 1 - AIMap.GetMapSizeX(), 3, 3) && AIRoad.BuildRoadDepot(t, t + 1)) return;
    }
  }
}
`);
writeFileSync(join(fixture, "openttd.cfg"), `[misc]
language = russian.lng
[game_scripts]
"OpenTTD Directorate" = 4
[network]
server_admin_port = ${port}
admin_password = truck-gate
allow_insecure_admin_login = true
server_game_type = local
server_name = "Truck Gate"
[game_creation]
map_x = 8
map_y = 8
starting_year = 2000
[difficulty]
industry_density = 5
number_towns = 0
terrain_type = 0
quantity_sea_lakes = 0
max_loan = 500000
[gui]
autosave_interval = 0
`);

const log = openSync(logPath, "w");
const server = spawn(openttd, ["-D", `127.0.0.1:${port + 1}`, "-c", join(fixture, "openttd.cfg"), "-x", "-X", "-g", "-G", seed, "-d", "script=4,net=1"], { cwd: fixture, stdio: ["ignore", log, log] });
const client = new AdminClient({
  host: "127.0.0.1", port, password: "truck-gate", name: "truck gate", version: "0.1.0",
  requestTimeoutMs: 60000, connectTimeoutMs: 10000, pingIntervalMs: 0,
  reconnect: { enabled: false, maxAttempts: 0, initialDelayMs: 100, maxDelayMs: 100 },
  codec: { maxPacketBytes: 1460, maxBufferedBytes: 65536, maxStringBytes: 1460 },
  maxResponseBytes: 1024 * 1024, maxResponseChunks: 256, maxPendingRequests: 16,
});
let passed = false;
try {
  await delay(2500);
  await client.connect();
  const gateway = new AdminOpenTtdGateway(client);
  const run = async (command, params = {}) => {
    const started = Date.now();
    const response = await gateway.execute({ command, company_id: 0, params });
    console.log(command, JSON.stringify(params), `${Date.now() - started}ms`, response.ok, JSON.stringify(response.payload).slice(0, 900));
    return response;
  };
  const refuse = async (params, code) => {
    const response = await run("launch_trucks", params);
    assert.equal(response.ok, false);
    assert.equal(response.payload.error.code, code);
  };
  await client.rcon('start_ai "Truck Fixture"');
  for (let i = 0; i < 80 && !/fixture ready|died unexpectedly/.test(readFileSync(logPath, "utf8")); i++) await delay(500);
  assert.ok(readFileSync(logPath, "utf8").includes("fixture ready"), "fixture AI did not finish a road");

  const assets = await run("list_road_assets");
  assert.equal(assets.ok, true);
  const source = assets.payload.stations.find((s) => s.supplies.includes("COAL"));
  const destination = assets.payload.stations.find((s) => s.accepts.includes("COAL"));
  assert.ok(source && destination);
  assert.equal(source.road_network, destination.road_network);
  const island = assets.payload.depots.find((d) => d.road_network !== source.road_network);
  assert.ok(island, "isolated depot must be in another road network");
  assert.ok(assets.payload.depots.some((d) => d.road_network === source.road_network));

  await refuse({ launch_id: "bad", cargo_label: "COAL", count: 21 }, "invalid_count");
  await refuse({ launch_id: "bad", cargo_label: "COAL", count: 1, depot_tile: island.depot_tile }, "depot_not_connected");
  await refuse({ launch_id: "bad", cargo_label: "COAL", count: 1, source_station_id: destination.station_id }, "station_does_not_supply_cargo");
  assert.equal((await run("truck_status")).payload.count, 0, "refused launches must not buy anything");

  const launch = { launch_id: "coal-1", cargo_label: "COAL", count: 5 };
  const launched = await run("launch_trucks", launch);
  assert.equal(launched.ok, true);
  assert.equal(launched.payload.started, 5);
  const replay = await run("launch_trucks", launch);
  assert.equal(replay.payload.replayed, true);
  assert.deepEqual(replay.payload.vehicle_ids, launched.payload.vehicle_ids);
  assert.equal((await run("truck_status", { launch_id: "coal-1" })).payload.count, 5);

  const deadline = Date.now() + Number.parseInt(process.env.OPENTTD_TRUCK_GATE_WAIT_MS ?? "150000", 10);
  let earned = false;
  while (!earned && Date.now() < deadline) {
    await delay(5000);
    const { payload } = await gateway.execute({ command: "truck_status", company_id: 0, params: { launch_id: "coal-1" } });
    console.log(payload.trucks.map((t) => `${t.state}@${t.location.x},${t.location.y} load=${t.cargo[0]?.load} profit=${t.profit_this_year + t.profit_last_year}${t.warning ? ` !${t.warning}` : ""}`).join(" | "));
    earned = payload.trucks.some((t) => t.profit_this_year + t.profit_last_year > 0);
  }
  assert.ok(earned, "no truck earned money in the wait window");
  assert.doesNotMatch(readFileSync(logPath, "utf8"), /made an error|died unexpectedly/);
  passed = true;
  console.log("TRUCK GATE PASSED");
} finally {
  await client.shutdown().catch(() => {});
  server.kill("SIGTERM");
  await delay(500);
  const errors = readFileSync(logPath, "utf8").split("\n").filter((line) => /made an error|died unexpectedly|Error:|FUNCTION/.test(line)).slice(0, 12);
  if (errors.length) console.log(errors.join("\n"));
  if (passed) rmSync(fixture, { recursive: true, force: true });
  else console.log(`fixture kept: ${fixture}`);
}
process.exit(passed ? 0 : 1);
