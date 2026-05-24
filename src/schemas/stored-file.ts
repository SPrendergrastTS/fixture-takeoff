import { z } from "zod";

export const storedFileIdSchema = z.object({
  id: z.string().min(1),
});
