import type { Course } from './types'

/** Course, lightness and extra search words for each of the 46 base dishes in the dataset. */
const T: Record<string, [Course, boolean, string]> = {
  'Aloo Paratha': ['main', false, 'potato bread breakfast punjabi'], 'Bhel Puri': ['snack', true, 'chaat'], 'Butter Chicken': ['main', false, 'murgh makhani curry gravy'],
  'Chettinad Chicken': ['main', false, 'curry murgh gravy'], 'Chicken Kathi Roll': ['snack', false, 'wrap frankie murgh'], 'Chilli Paneer': ['main', false, 'indo chinese starter'],
  'Chocolate Brownie': ['dessert', false, 'sweet cake meetha'], 'Chole Bhature': ['main', false, 'chana chickpea punjabi'], 'Crab Masala': ['main', false, 'seafood curry'],
  Dabeli: ['snack', false, 'gujarati bun'], 'Dal Makhani': ['main', false, 'lentil daal curry'], 'Egg Biryani': ['main', false, 'anda rice'],
  'Egg Fried Rice': ['main', false, 'anda chawal'], 'Fish Fry': ['main', false, 'seafood machli starter'], 'Fruit Custard': ['dessert', true, 'sweet meetha'],
  'Grilled Chicken Bowl': ['main', true, 'protein healthy murgh'], 'Gulab Jamun': ['dessert', false, 'sweet meetha mithai'], 'Hyderabadi Chicken Biryani': ['main', false, 'murgh dum rice'],
  'Idli Sambar': ['main', true, 'breakfast steamed tiffin'], 'Jeera Rice': ['side', true, 'chawal cumin'], 'Kadai Paneer': ['main', false, 'curry sabzi gravy'],
  'Kung Pao Chicken': ['main', false, 'murgh stir fry'], 'Lemon Rice': ['main', true, 'chawal chitranna'], 'Masala Dosa': ['main', false, 'breakfast crepe tiffin'],
  'Medu Vada': ['snack', false, 'breakfast tiffin'], 'Millet Khichdi': ['main', true, 'healthy comfort daal'], 'Mutton Biryani': ['main', false, 'gosht lamb dum rice'],
  'Mysore Masala Dosa': ['main', false, 'breakfast crepe tiffin'], 'Paneer Biryani': ['main', false, 'dum rice'], 'Paneer Butter Masala': ['main', false, 'curry sabzi gravy makhani'],
  'Paneer Tikka Salad': ['main', true, 'healthy bowl'], 'Pani Puri': ['snack', true, 'golgappa puchka chaat'], 'Pav Bhaji': ['main', false, 'bread bhaji'],
  'Peanut Chikki': ['dessert', false, 'sweet meetha brittle'], 'Prawn Curry': ['main', false, 'seafood shrimp jhinga gravy'], 'Quinoa Salad': ['main', true, 'healthy bowl'],
  Rasmalai: ['dessert', false, 'sweet meetha mithai'], 'Rava Upma': ['main', true, 'breakfast semolina'], 'Rogan Josh': ['main', false, 'mutton lamb kashmiri curry gravy'],
  'Schezwan Fried Rice': ['main', false, 'chawal indo chinese'], 'Sprouts Chaat': ['snack', true, 'healthy protein'], 'Vada Pav': ['snack', false, 'burger bun mumbai'],
  'Veg Dum Biryani': ['main', false, 'vegetable rice'], 'Veg Hakka Noodles': ['main', false, 'vegetable chowmein'], 'Veg Manchurian': ['main', false, 'vegetable gobi indo chinese'],
  'Veg Thali (Coastal)': ['main', false, 'vegetable platter meal'],
}
export const baseNameOf = (name: string) => name.replace(/ \((Combo|Large|Regular|Special)\)$/, '')
export const classify = (base: string) => {
  const [course, light, words] = T[base] ?? ['main', false, '']
  return { course, light, words }
}
