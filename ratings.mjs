import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";

const store = getStore({ name: "falafel-public-ratings", consistency: "strong" });
const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store, max-age=0",
  "x-content-type-options": "nosniff"
};

function reply(status, payload) {
  return new Response(JSON.stringify(payload), { status, headers: HEADERS });
}

function validClientId(value) {
  return typeof value === "string" && value.length >= 16 && value.length <= 100 && /^[a-zA-Z0-9_-]+$/.test(value);
}

function clientKey(clientId) {
  return createHash("sha256").update(clientId).digest("hex");
}

async function getStats() {
  const { blobs = [] } = await store.list({ prefix: "rating:" });
  const records = await Promise.all(
    blobs.map(({ key }) => store.get(key, { type: "json" }).catch(() => null))
  );
  const ratings = records
    .map(record => Number(record?.rating))
    .filter(value => Number.isInteger(value) && value >= 1 && value <= 5);
  const count = ratings.length;
  const average = count ? ratings.reduce((sum, value) => sum + value, 0) / count : 0;
  const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const value of ratings) distribution[value] += 1;
  return { count, average: Number(average.toFixed(2)), distribution };
}

function validOrigin(request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === new URL(request.url).host;
  } catch {
    return false;
  }
}

export default async (request) => {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") return new Response(null, { status: 204, headers: HEADERS });
  if (method !== "GET" && method !== "POST") return reply(405, { error: "الطريقة غير مسموحة." });
  if (!validOrigin(request)) return reply(403, { error: "مصدر الطلب غير مسموح." });

  try {
    if (method === "GET") {
      const url = new URL(request.url);
      const clientId = url.searchParams.get("clientId") || "";
      const stats = await getStats();
      let userRating = null;
      if (validClientId(clientId)) {
        const record = await store.get(`rating:${clientKey(clientId)}`, { type: "json" }).catch(() => null);
        if (Number.isInteger(Number(record?.rating)) && Number(record.rating) >= 1 && Number(record.rating) <= 5) {
          userRating = Number(record.rating);
        }
      }
      return reply(200, { ...stats, userRating });
    }

    const contentType = request.headers.get("content-type") || "";
    if (!contentType.toLowerCase().includes("application/json")) {
      return reply(415, { error: "نوع البيانات غير مدعوم." });
    }
    const payload = await request.json().catch(() => null);
    if (!payload || typeof payload !== "object") return reply(400, { error: "تعذر قراءة التقييم." });
    if (!validClientId(payload.clientId)) return reply(400, { error: "تعذر التحقق من هذا المتصفح. حدّث الصفحة وحاول مجدداً." });
    const rating = Number(payload.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return reply(400, { error: "اختر تقييماً من نجمة واحدة إلى خمس نجوم." });
    }

    const key = `rating:${clientKey(payload.clientId)}`;
    const previous = await store.get(key, { type: "json" }).catch(() => null);
    const now = new Date().toISOString();
    await store.setJSON(key, {
      rating,
      createdAt: previous?.createdAt || now,
      updatedAt: now
    });

    const stats = await getStats();
    return reply(200, { ok: true, ...stats, userRating: rating });
  } catch (error) {
    console.error("Ratings function error:", error);
    return reply(500, { error: "حدث خطأ أثناء حفظ التقييم. حاول مرة أخرى لاحقاً." });
  }
};
