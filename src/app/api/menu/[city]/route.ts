import { CITY_CENTRES } from '@/domain/geo'
import { riderKmph } from '@/domain/traffic'
import { CITIES } from '@/domain/types'
import { AppError } from '@/server/errors'
import { menuFor } from '@/server/menu'
import { serve } from '@/server/pipeline'

export const revalidate = 900
export const dynamicParams = false
export const generateStaticParams = () => CITIES.map(city => ({ city }))

export const GET = serve<{ city: string }>(async (_, { city: asked }) => {
  const city = CITIES.find(c => c === asked)
  if (!city) throw new AppError('NOT_FOUND', 'Twiggy does not deliver there.')
  return Response.json(menuFor(city, CITY_CENTRES[city], { diet: 'nonveg', allergens: [], kitchen: 'any' }, riderKmph(city, new Date())))
})
