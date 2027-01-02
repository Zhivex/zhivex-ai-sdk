import { z } from "zod";

const point = { x: z.number().int().nonnegative(), y: z.number().int().nonnegative() };
export const action = z.discriminatedUnion("type", [
  z.object({ type: z.literal("click"), ...point, button: z.enum(["left", "right", "wheel", "back", "forward"]).optional() }).strict(),
  z.object({ type: z.literal("double_click"), ...point }).strict(),
  z.object({ type: z.literal("move"), ...point }).strict(),
  z.object({ type: z.literal("drag"), path: z.array(z.object(point).strict()).min(1).max(1000) }).strict(),
  z.object({ type: z.literal("scroll"), ...point, scroll_x: z.number().int(), scroll_y: z.number().int() }).strict(),
  z.object({ type: z.literal("keypress"), keys: z.array(z.string().min(1).max(128)).min(1).max(16) }).strict(),
  z.object({ type: z.literal("type"), text: z.string().max(16000) }).strict(),
  z.object({ type: z.literal("wait") }).strict(),
  z.object({ type: z.literal("screenshot") }).strict()
]);
const check = z.object({ id: z.string().min(1), code: z.string().nullable().optional(), message: z.string().nullable().optional() }).catchall(z.json());
export const computerInputSchema = z.object({
  actions: z.array(action).min(1).max(100),
  call_id: z.string().min(1).optional(),
  pending_safety_checks: z.array(check).max(100).optional()
}).superRefine((input, ctx) => {
  const ids = input.pending_safety_checks?.map((entry) => entry.id) ?? [];
  if (new Set(ids).size !== ids.length) ctx.addIssue({ code: "custom", message: "Duplicate computer safety check identifiers." });
});

export const computerScreenshotSchema = z.object({
  type: z.literal("computer_screenshot"),
  image_url: z.string().max(12 * 1024 * 1024).refine((value) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value) || /^https:\/\/\S+$/.test(value), "Expected an image data URL or HTTPS URL."),
  detail: z.literal("original").optional()
});
