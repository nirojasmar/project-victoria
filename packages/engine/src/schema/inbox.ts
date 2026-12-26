import { z } from "zod";
import {
  NewsTemplateCategorySchema,
  NewsTemplateSeveritySchema,
} from "./interactiveEvents";

/**
 * Categoría de mensaje del Buzón; incluye "minister" para memorandos de
 * ministros IA y "cabinet" para memorandos y escándalos del gabinete v2.
 */
export const INBOX_CATEGORIES = [...NewsTemplateCategorySchema.options, "cabinet"] as const;
export const InboxCategorySchema = z.enum(INBOX_CATEGORIES);

export type InboxCategory = z.infer<typeof InboxCategorySchema>;

/** Mensaje del Buzón del jugador. */
export const InboxMessageSchema = z
  .object({
    id: z.string().min(1),
    tick: z.number().int().nonnegative(),
    date: z.string().min(1),
    category: InboxCategorySchema,
    sender: z.string().min(1),
    title: z.string().min(1),
    body: z.string().min(1),
    severity: NewsTemplateSeveritySchema,
    read: z.boolean(),
    linkedEventId: z.string().min(1).optional(),
  })
  .strict();

/** Mensaje del Buzón del jugador. */
export type InboxMessage = z.infer<typeof InboxMessageSchema>;
