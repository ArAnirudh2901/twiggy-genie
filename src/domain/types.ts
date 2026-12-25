export const ALLERGENS = ['peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish'] as const
export type Allergen = (typeof ALLERGENS)[number]
export const DIETS = ['veg', 'jain', 'eggetarian', 'nonveg'] as const
export type Diet = (typeof DIETS)[number]
export const CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const
export type City = (typeof CITIES)[number]
export const CUISINES = ['South Indian', 'North Indian', 'Chinese', 'Street Food', 'Healthy', 'Seafood', 'Biryani', 'Desserts'] as const
export type Cuisine = (typeof CUISINES)[number]
/** What else a kitchen cooks. `any` as a preference means the user does not mind. */
export const KITCHENS = ['any', 'no_meat', 'pure_veg'] as const
export type Kitchen = (typeof KITCHENS)[number]
export type Course = 'main' | 'snack' | 'side' | 'dessert'
export interface Point { lat: number; lng: number }

export interface Restaurant extends Point {
  id: string; name: string; city: City; cuisine: Cuisine; description: string; descriptionFlagged: boolean
  rating: number; openHours: string; isOpen: boolean; priceBand: number
}
export interface Dish {
  id: string; restaurantId: string; name: string; baseName: string; vegType: 'veg' | 'egg' | 'nonveg'; jainFriendly: boolean
  spiceLevel: number; allergens: string[]; price: number; prepMinutes: number; rating: number; course: Course; light: boolean
}
/** What a user may be served. Allergens are canonical where known, otherwise the user's own word. */
export interface FoodRules { diet: Diet; allergens: string[]; kitchen?: Kitchen }
/** Dish ids this person marked. A loved dish ranks higher. A disliked one is offered only when nothing else fits. */
export interface Taste { loved?: ReadonlySet<string>; disliked?: ReadonlySet<string> }
export interface Eater extends FoodRules, Taste { city: City; location: Point; /** Rider speed at this hour, for real people. */ kmph?: number | null }
