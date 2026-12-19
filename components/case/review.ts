import { z } from 'zod';

export const ReviewInput = z.object({
  action: z.enum(['APPROVE', 'REJECT', 'REFER']),
  note: z.string().trim().min(1, 'A note is required').max(2000),
  reviewer: z.string().trim().min(1).max(100).optional(),
});

export interface ReviewRow {
  id: string;
  action: string;
  note: string;
  reviewer: string;
  createdAt: string;
}
