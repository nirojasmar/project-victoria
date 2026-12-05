import { z } from "zod";
import {
  NewsTemplateCategorySchema,
  NewsTemplateSeveritySchema,
} from "./interactiveEvents";

/** Mensaje del Buzón del jugador. */
export const InboxMessageSchema = z
  .object({
    id: z.string().min(1),
    tick: z.number().int().nonnegative(),
    date: z.string().min(1),
    category: NewsTemplateCategorySchema,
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
