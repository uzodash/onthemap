package io.github.uzodash.onthemap.watch;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Puts a route that was sent into the style made by "make-map.mjs --template". */
final class SentStyle {

    private SentStyle() {}

    static String of(String template, File map) throws IOException, JSONException {
        JSONObject route = new JSONObject(new String(Files.readAllBytes(new File(map, "route.json").toPath()), StandardCharsets.UTF_8));
        JSONArray lines = route.getJSONArray("lines");
        JSONArray waypoints = route.getJSONArray("waypoints");
        String name = route.getString("name");

        JSONArray points = new JSONArray();
        for (int i = 0; i < waypoints.length(); i++) {
            JSONObject waypoint = waypoints.getJSONObject(i);
            points.put(point("waypoint", waypoint.getString("name"), waypoint.getJSONArray("at")));
        }
        if (lines.length() > 0) {
            // The end goes first, so the start stays visible on a round trip.
            JSONArray last = lines.getJSONArray(lines.length() - 1);
            points.put(point("end", name, last.getJSONArray(last.length() - 1)));
            points.put(point("start", name, lines.getJSONArray(0).getJSONArray(0)));
        }

        JSONObject style = new JSONObject(template.replace("{folder}", map.getAbsolutePath()));
        JSONObject sources = style.getJSONObject("sources");
        sources.getJSONObject("route-watch").put("data", feature("MultiLineString", lines, new JSONObject().put("name", name)));
        sources.getJSONObject("route-watch-points").put("data", new JSONObject().put("type", "FeatureCollection").put("features", points));
        // Set when only a map was sent.
        JSONArray view = route.optJSONArray("view");
        style.put("metadata", new JSONObject().put("view", view != null ? view : bounds(lines, waypoints)));
        return style.toString();
    }

    private static JSONObject point(String kind, String name, JSONArray at) throws JSONException {
        return feature("Point", at, new JSONObject().put("kind", kind).put("name", name));
    }

    private static JSONObject feature(String type, JSONArray coordinates, JSONObject properties) throws JSONException {
        return new JSONObject().put("type", "Feature").put("properties", properties)
            .put("geometry", new JSONObject().put("type", type).put("coordinates", coordinates));
    }

    private static JSONArray bounds(JSONArray lines, JSONArray waypoints) throws JSONException {
        double[] box = {180, 90, -180, -90};
        for (int i = 0; i < lines.length(); i++) {
            JSONArray line = lines.getJSONArray(i);
            for (int j = 0; j < line.length(); j++) grow(box, line.getJSONArray(j));
        }
        for (int i = 0; i < waypoints.length(); i++) grow(box, waypoints.getJSONObject(i).getJSONArray("at"));
        return new JSONArray(box);
    }

    private static void grow(double[] box, JSONArray at) throws JSONException {
        box[0] = Math.min(box[0], at.getDouble(0));
        box[1] = Math.min(box[1], at.getDouble(1));
        box[2] = Math.max(box[2], at.getDouble(0));
        box[3] = Math.max(box[3], at.getDouble(1));
    }
}
