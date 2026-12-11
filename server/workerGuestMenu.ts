import type { Client } from 'pg';

const guestSnapshot = `
WITH cafe AS (
  SELECT r.id, r.name, r.name_ar AS "nameAr", r.slug, r.custom_domain AS "customDomain", r.theme, r.brand_accent_hex AS "brandAccentHex", r.currency, r.timezone,
    r.logo_url AS "logoUrl", r.cover_media_url AS "coverMediaUrl", r.cover_media_type AS "coverMediaType",
    r.cuisine_type AS "cuisineType", r.cuisine_type_ar AS "cuisineTypeAr",
    r.address, r.address_ar AS "addressAr", r.phone,
    r.opening_hours AS "openingHours", r.opening_hours_ar AS "openingHoursAr",
    r.open_time AS "openTime", r.close_time AS "closeTime",
    (COALESCE(r.venue_config, '{}'::jsonb) - 'dailyOrderPin' - 'posOutboundWebhookUrl' - 'kitchenPrinterUrl') AS "venueConfig",
    r.ordering_mode AS "orderingMode", r.payment_gateway AS "paymentGateway",
    r.google_maps_review_url AS "googleMapsReviewUrl", r.reservations_enabled AS "reservationsEnabled",
    r.waitlist_enabled AS "waitlistEnabled", r.drive_thru_enabled AS "driveThruEnabled",
    r.pager_mini_game_enabled AS "pagerMiniGameEnabled", r.slot_interval_mins AS "slotIntervalMins",
    r.default_turn_duration_mins AS "defaultTurnDurationMins",
    r.reservation_deposit_amount::text AS "reservationDepositAmount"
  FROM restaurants r
  LEFT JOIN tenants t ON t.id = r.tenant_id
  WHERE r.id = $1 AND r.status = 'active' AND r.hidden = false
    AND (t.id IS NULL OR (t.status = 'active' AND t.subscription_status <> 'cancelled'))
), cats AS (
  SELECT c.id, c.restaurant_id AS "restaurantId", c.title, c.title_ar AS "titleAr",
    c.menu_group AS "menuGroup", c.is_visible AS "isVisible",
    c.available_from AS "availableFrom", c.available_until AS "availableUntil", c."order",
    to_char(c.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
  FROM categories c JOIN cafe ON cafe.id = c.restaurant_id WHERE c.is_visible = true
), items AS (
  SELECT i.id, i.category_id AS "categoryId", i.name, i.name_ar AS "nameAr",
    i.description, i.description_ar AS "descriptionAr",
    i.price::text AS price, i.discount::text AS discount, i.unit,
    i.image_url AS "imageUrl", i.is_available AS "isAvailable",
    i.special_date AS "specialDate", i.has_multiple_pricing AS "hasMultiplePricing",
    i.modifier_groups AS "modifierGroups", i.tags, i.allergen_tags AS "allergenTags",
    i.prep_time_mins AS "prepTimeMins", i.aggregator_overrides AS "aggregatorOverrides", i."order",
    to_char(i.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt",
    to_char(i.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "updatedAt"
  FROM menu_items i JOIN cats ON cats.id = i.category_id WHERE i.is_available = true
), variants AS (
  SELECT v.id, v.menu_item_id AS "menuItemId", v.label, v.label_ar AS "labelAr",
    v.price::text AS price,
    v.discount::text AS discount, v.unit, v."order",
    to_char(v.created_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS "createdAt"
  FROM menu_item_price_variants v JOIN items ON items.id = v.menu_item_id
)
SELECT json_build_object(
  'restaurant', row_to_json(cafe),
  'categories', COALESCE((SELECT json_agg(cats ORDER BY "order", id) FROM cats), '[]'::json),
  'items', COALESCE((SELECT json_agg(items ORDER BY "order", id) FROM items), '[]'::json),
  'variants', COALESCE((SELECT json_agg(variants ORDER BY "order", "menuItemId", id) FROM variants), '[]'::json)
)::text AS body FROM cafe`;

export function guestMenuId(request: Request): string | undefined {
  if (!['GET', 'HEAD'].includes(request.method)) return;
  return new URL(request.url).pathname.match(/^\/api\/menu\/public\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/?$/i)?.[1];
}

export async function serveGuestMenu(request: Request, id: string, client: Client): Promise<Response> {
  const { rows } = await client.query<{ body: string }>(guestSnapshot, [id]);
  if (!rows.length) return Response.json({ message: 'Café unavailable' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  return new Response(request.method === 'HEAD' ? null : rows[0].body, {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
