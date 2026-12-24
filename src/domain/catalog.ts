import rawDishes from '../../data/dishes.json'
import rawRestaurants from '../../data/restaurants.json'
import { sanitiseMerchantText } from './sanitize'
import { baseNameOf, classify } from './taxonomy'
import { KITCHENS, type City, type Cuisine, type Dish, type Kitchen, type Restaurant } from './types'

export const restaurants: readonly Restaurant[] = rawRestaurants.map(r => {
  const { text, flagged } = sanitiseMerchantText(r.description)
  return {
    id: r.id, name: r.name, city: r.city as City, cuisine: r.cuisine as Cuisine, description: text, descriptionFlagged: flagged,
    lat: r.lat, lng: r.lng, rating: r.rating, openHours: r.open_hours, isOpen: r.is_open, priceBand: r.price_band,
  }
})
export const dishes: readonly Dish[] = rawDishes.map(d => {
  const baseName = baseNameOf(d.name)
  const { course, light } = classify(baseName)
  return {
    id: d.id, restaurantId: d.restaurant_id, name: d.name, baseName, vegType: d.veg_type as Dish['vegType'], jainFriendly: d.jain_friendly,
    spiceLevel: d.spice_level, allergens: d.allergens, price: d.price, prepMinutes: d.prep_minutes, rating: d.rating, course, light,
  }
})
const byRestaurant = Map.groupBy(dishes, d => d.restaurantId)
const byCity = Map.groupBy(restaurants, r => r.city)
const restaurantIndex = new Map(restaurants.map(r => [r.id, r]))
const dishIndex = new Map(dishes.map(d => [d.id, d]))

export const getRestaurant = (id: string) => restaurantIndex.get(id)
export const getDish = (id: string) => dishIndex.get(id)
export const menuOf = (restaurantId: string) => byRestaurant.get(restaurantId) ?? []
/** The dataset lists some dishes twice in one kitchen. To a person they are one dish. */
export const twinsOf = (dishId: string) => { const d = getDish(dishId); return d ? menuOf(d.restaurantId).filter(x => x.name === d.name).map(x => x.id) : [] }
export const restaurantsIn = (city: City) => byCity.get(city) ?? []
const KITCHEN = new Map<string, Kitchen>(restaurants.map(r => { const m = menuOf(r.id); return [r.id, m.every(d => d.vegType === 'veg') ? 'pure_veg' : m.every(d => d.vegType !== 'nonveg') ? 'no_meat' : 'any'] }))
/** Decided from the whole menu, never from what a kitchen says about itself. */
export const kitchenOf = (restaurantId: string): Kitchen => KITCHEN.get(restaurantId) ?? 'any'
export const kitchenFits = (restaurantId: string, want: Kitchen = 'any') => KITCHENS.indexOf(kitchenOf(restaurantId)) >= KITCHENS.indexOf(want)
export const openKitchens = (city: City, want: Kitchen) => restaurantsIn(city).filter(r => r.isOpen && kitchenFits(r.id, want)).length
