/*
 * Building in and around towns: airports, drive-through road stops, trees, and level land.
 * Every command only checks unless dry_run is false.
 */
D4_TREE_MAX_TILES <- 1200;
D4_TREE_MAX_PLANTED <- 250;
D4_LEVEL_MAX_TILES <- 400;

function D4_TownRating(tile, company_id) {
	local town = GSTile.GetClosestTown(tile);
	return GSTown.IsValidTown(town) ? { town_id = town, name = GSTown.GetName(town), rating = GSTown.GetRating(town, company_id) } : null;
}

/* x, y is the northern corner tile. The large airport is preferred, as every plane can use it. */
function D4_BuildAirport(company_id, params) {
	local request = D4_ParseRailRequest(company_id, params, { x = "integer", y = "integer", dry_run = "bool" });
	if (!request.ok) return request;
	foreach (key in ["x", "y"]) if (!D4_Has(params, key)) return D4_TruckFail("missing_field", key);
	local point = D4_Point(params.x, params.y);
	if (!D4_IsPointOnMap(point)) return D4_TruckFail("out_of_map", "");
	local mode = GSCompanyMode(company_id);
	if (!GSCompanyMode.IsValid()) return D4_TruckFail("invalid_company", company_id.tostring());
	local type = null;
	foreach (candidate in [GSAirport.AT_LARGE, GSAirport.AT_SMALL]) if (type == null && GSAirport.IsValidAirportType(candidate)) type = candidate;
	if (type == null) return D4_TruckFail("airport_type_unavailable", "");
	local tile = D4_ToTile(point);
	local width = GSAirport.GetAirportWidth(type);
	local height = GSAirport.GetAirportHeight(type);
	if (!D4_IsPointOnMap(D4_Point(params.x + width - 1, params.y + height - 1))) return D4_TruckFail("out_of_map", "");
	local radius = GSAirport.GetAirportCoverageRadius(type);
	local cargoes = GSCargoList();
	local accepts = [];
	local supplies = [];
	for (local c = cargoes.Begin(); !cargoes.IsEnd(); c = cargoes.Next()) {
		if (GSTile.GetCargoAcceptance(tile, c, width, height, radius) >= 8) accepts.append(D4_SafeCargoLabel(c));
		if (GSTile.GetCargoProduction(tile, c, width, height, radius) > 0) supplies.append(D4_SafeCargoLabel(c));
	}
	local cost = 0;
	{
		local test = GSTestMode();
		local account = GSAccounting();
		if (!GSAirport.BuildAirport(tile, type, GSStation.STATION_NEW)) return D4_TruckFail("airport_not_buildable", GSError.GetLastErrorString());
		cost = account.GetCosts();
	}
	local payload = { location = point, width = width, height = height, cost = cost, accepts = accepts, supplies = supplies, town = D4_TownRating(tile, company_id), built = false };
	if (request.dry_run) return { ok = true, payload = payload };
	if (!D4_EnsureCompanyFunds(company_id, cost)) return D4_TruckFail("insufficient_funds", cost.tostring());
	if (!GSAirport.BuildAirport(tile, type, GSStation.STATION_NEW)) return D4_TruckFail("airport_build_failed", GSError.GetLastErrorString());
	payload.built = true;
	payload.station_id <- GSStation.GetStationID(tile);
	payload.name <- GSBaseStation.GetName(payload.station_id);
	return { ok = true, payload = payload };
}

/* A drive-through stop on a straight road tile. Without join_station_id it becomes a station of its own. */
function D4_BuildRoadStop(company_id, params) {
	local request = D4_ParseRailRequest(company_id, params, { x = "integer", y = "integer", axis = "string", stop_type = "string", join_station_id = "integer", dry_run = "bool" });
	if (!request.ok) return request;
	foreach (key in ["x", "y", "axis", "stop_type"]) if (!D4_Has(params, key)) return D4_TruckFail("missing_field", key);
	if (params.axis != "x" && params.axis != "y") return D4_TruckFail("invalid_axis", "x or y");
	if (params.stop_type != "bus" && params.stop_type != "truck") return D4_TruckFail("invalid_stop_type", "bus or truck");
	local point = D4_Point(params.x, params.y);
	local next = params.axis == "x" ? D4_Point(params.x + 1, params.y) : D4_Point(params.x, params.y + 1);
	if (!D4_IsPointOnMap(point) || !D4_IsPointOnMap(next)) return D4_TruckFail("out_of_map", "");
	local mode = GSCompanyMode(company_id);
	if (!GSCompanyMode.IsValid()) return D4_TruckFail("invalid_company", company_id.tostring());
	if (!D4_SelectRoadType()) return D4_TruckFail("road_type_unavailable", "");
	local join = GSStation.STATION_NEW;
	if (D4_Has(params, "join_station_id")) {
		join = params.join_station_id;
		if (!GSStation.IsValidStation(join) || GSBaseStation.GetOwner(join) != company_id) return D4_TruckFail("invalid_station", join.tostring());
	}
	local tile = D4_ToTile(point);
	local front = D4_ToTile(next);
	local kind = params.stop_type == "bus" ? GSRoad.ROADVEHTYPE_BUS : GSRoad.ROADVEHTYPE_TRUCK;
	local cost = 0;
	{
		local test = GSTestMode();
		local account = GSAccounting();
		if (!GSRoad.BuildDriveThroughRoadStation(tile, front, kind, join)) return D4_TruckFail("road_stop_not_buildable", GSError.GetLastErrorString());
		cost = account.GetCosts();
	}
	local payload = { location = point, stop_type = params.stop_type, cost = cost, town = D4_TownRating(tile, company_id), built = false };
	if (request.dry_run) return { ok = true, payload = payload };
	if (!D4_EnsureCompanyFunds(company_id, cost)) return D4_TruckFail("insufficient_funds", cost.tostring());
	if (!GSRoad.BuildDriveThroughRoadStation(tile, front, kind, join)) return D4_TruckFail("road_stop_build_failed", GSError.GetLastErrorString());
	payload.built = true;
	payload.station_id <- GSStation.GetStationID(tile);
	payload.name <- GSBaseStation.GetName(payload.station_id);
	return { ok = true, payload = payload };
}

function D4_ParseArea(company_id, params, max_tiles) {
	local request = D4_ParseRailRequest(company_id, params, { x0 = "integer", y0 = "integer", x1 = "integer", y1 = "integer", dry_run = "bool" });
	if (!request.ok) return request;
	foreach (key in ["x0", "y0", "x1", "y1"]) if (!D4_Has(params, key)) return D4_TruckFail("missing_field", key);
	if (!D4_IsPointOnMap(D4_Point(params.x0, params.y0)) || !D4_IsPointOnMap(D4_Point(params.x1, params.y1))) return D4_TruckFail("out_of_map", "");
	local tiles = (abs(params.x1 - params.x0) + 1) * (abs(params.y1 - params.y0) + 1);
	if (tiles > max_tiles) return D4_TruckFail("area_too_large", max_tiles.tostring());
	return request;
}

/* Only bare tiles count for the town's opinion, so tiles that already have trees are skipped. */
function D4_PlantTrees(company_id, params) {
	local request = D4_ParseArea(company_id, params, D4_TREE_MAX_TILES);
	if (!request.ok) return request;
	local mode = GSCompanyMode(company_id);
	if (!GSCompanyMode.IsValid()) return D4_TruckFail("invalid_company", company_id.tostring());
	local x0 = min(params.x0, params.x1);
	local x1 = max(params.x0, params.x1);
	local y0 = min(params.y0, params.y1);
	local y1 = max(params.y0, params.y1);
	local bare = [];
	for (local y = y0; y <= y1; y++) for (local x = x0; x <= x1; x++) {
		local tile = GSMap.GetTileIndex(x, y);
		if (GSTile.IsBuildable(tile) && !GSTile.HasTreeOnTile(tile) && !GSTile.IsWaterTile(tile)) bare.append(tile);
	}
	local center = GSMap.GetTileIndex((x0 + x1) / 2, (y0 + y1) / 2);
	local payload = { bare_tiles = bare.len(), planted = 0, cost = 0, truncated = false, town = null };
	if (!request.dry_run) {
		local account = GSAccounting();
		foreach (tile in bare) {
			if (payload.planted >= D4_TREE_MAX_PLANTED) { payload.truncated = true; break; }
			if (GSTile.PlantTree(tile)) payload.planted++;
			else if (GSError.GetLastError() == GSError.ERR_NOT_ENOUGH_CASH) return D4_TruckFail("insufficient_funds", payload.planted.tostring());
		}
		payload.cost = account.GetCosts();
	}
	payload.town = D4_TownRating(center, company_id);
	return { ok = true, payload = payload };
}

/* Brings the area to the height of the northern corner of x0, y0, as dragging the level tool does. */
function D4_LevelLand(company_id, params) {
	local request = D4_ParseArea(company_id, params, D4_LEVEL_MAX_TILES);
	if (!request.ok) return request;
	local mode = GSCompanyMode(company_id);
	if (!GSCompanyMode.IsValid()) return D4_TruckFail("invalid_company", company_id.tostring());
	local start = GSMap.GetTileIndex(params.x0, params.y0);
	local end = GSMap.GetTileIndex(params.x1, params.y1);
	local cost = 0;
	{
		local test = GSTestMode();
		local account = GSAccounting();
		if (!GSTile.LevelTiles(start, end)) return D4_TruckFail("land_not_levelable", GSError.GetLastErrorString());
		cost = account.GetCosts();
	}
	local payload = { height = GSTile.GetCornerHeight(start, GSTile.CORNER_N), cost = cost, levelled = false };
	if (request.dry_run) return { ok = true, payload = payload };
	if (!D4_EnsureCompanyFunds(company_id, cost)) return D4_TruckFail("insufficient_funds", cost.tostring());
	if (!GSTile.LevelTiles(start, end)) return D4_TruckFail("level_failed", GSError.GetLastErrorString());
	payload.levelled = true;
	return { ok = true, payload = payload };
}
