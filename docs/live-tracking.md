# Uber-style live driver location

The requester booking screen renders a real native map with the ambulance marker
from `GET /api/bookings/:id/tracking`. While the screen is foregrounded it also
opens an authenticated Socket.IO subscription so a new crew GPS fix triggers an
immediate REST re-fetch instead of waiting for the polling interval.

## Flow

1. Crew explicitly starts sharing on the active trip.
2. `POST /api/crew/me/trips/:id/location` stores a server-stamped fix.
3. Backend emits `booking:tracking-updated` to `booking:<bookingId>`.
4. Requester re-fetches `GET /api/bookings/:id/tracking`.
5. Map markers, `isLive`, stale notice and ETA all come from the REST response.

The socket payload is only a wake-up hint. It contains no patient details and is
never used to invent a live position or ETA.

## Map behaviour

- The ambulance pin moves to each accepted server fix. The camera eases between
  fixes, so movement still reads smoothly without inventing positions between
  updates.
- While `isLive` is true the camera follows the ambulance at street zoom with a
  slight pitch and the recorded heading, like a ride-hailing app.
- Dragging the map stops the follow. A locate button appears to re-attach it.
- When the fix is stale the camera frames pickup, destination, the ambulance last
  known point and the recorded trail once, then leaves the map alone.
- Every pin carries a short label, and a light casing keeps the GPS trail
  readable over both pale and dark tiles.
- Maps start flat so street names and nearby landmarks stay readable around the
  pin. The 3D button switches to a tilted map with extruded buildings; it
  changes the camera only, never the data.
- Every map has a "Bigger map" control. It opens a full-screen map with the same
  markers, trail, caption and follow state, plus zoom buttons and a small legend
  (Ambulance, Hospital, You, Pickup). "Smaller" returns to the page. The
  full-screen view is a bigger window on the same backend data, not a separate
  mode, so a stale fix stays visibly stale there too.

There is no route geometry from the backend. The trail is the ordered list of
accepted fixes (`recentLocations`), and ETA remains the backend's straight-line
estimate.

## Map provider

- Android and iOS: Mapbox via `@rnmapbox/maps`.
- Web: schematic preview, clearly labelled. `@rnmapbox/maps` is native-only here.

Set `EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN` (public, `pk.ey...`) for every build. It is
read at runtime by `NativeMap.tsx`. Without it the map area shows a short
"Map is not set up in this build" notice instead of blank tiles. Location search
and reverse geocoding do **not** use this token: they go through
`/locations/search` and `/locations/reverse-geocode`, where the backend owns the
Google provider and key.

Set `EXPO_PUBLIC_MAPBOX_STYLE_URL` to a Mapbox Studio style URL to give the map
MediMove branding. Leave it empty for Mapbox Streets. A custom style must keep
the `composite` vector source for the 3D buildings layer to appear; if it does
not, the flat map still works.

Mapbox attribution and the Mapbox logo stay visible on the map. Do not hide
them.

`@rnmapbox/maps` is a native module, so a new development or production build is
required after this change. JavaScript-only changes still reload normally.

Set `EXPO_PUBLIC_REALTIME_URL` only if Socket.IO is served from a different
origin; otherwise it is derived from `EXPO_PUBLIC_API_BASE_URL` by removing the
`/api` suffix.
