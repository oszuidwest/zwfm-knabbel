import { z } from 'zod'

export const stationSchema = z.object({
  name: z.string().min(1, 'Naam is verplicht'),
})

export type StationFormData = z.infer<typeof stationSchema>
