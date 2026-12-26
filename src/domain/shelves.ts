export interface Shelf { name: string; picture: string; has: RegExp }
export const SHELVES: readonly Shelf[] = [
  { name: 'Biryani', picture: 'Hyderabadi Chicken Biryani', has: /biryani/i },
  { name: 'Dosa, idli', picture: 'Masala Dosa', has: /dosa|idli|medu vada|upma/i },
  { name: 'Curries', picture: 'Paneer Butter Masala', has: /makhani|butter chicken|butter masala|kadai|rogan|chettinad|curry|crab masala/i },
  { name: 'Parathas', picture: 'Aloo Paratha', has: /paratha|bhature/i },
  { name: 'Chaat, rolls', picture: 'Pani Puri', has: /vada pav|pav bhaji|puri|dabeli|roll|chaat/i },
  { name: 'Chinese', picture: 'Veg Hakka Noodles', has: /noodles|fried rice|manchurian|kung pao|chilli paneer/i },
  { name: 'Rice, thali', picture: 'Veg Thali (Coastal)', has: /lemon rice|jeera|thali|khichdi/i },
  { name: 'Salads', picture: 'Quinoa Salad', has: /salad|bowl|sprouts/i },
  { name: 'Seafood', picture: 'Prawn Curry', has: /fish|crab|prawn/i },
  { name: 'Sweets', picture: 'Gulab Jamun', has: /rasmalai|custard|chikki|jamun|brownie/i },
]
export const shelfWord = (name: string) => (name === 'Chinese' ? name : name.toLowerCase())
export const shelfPath = (name: string) => `/menu?for=${encodeURIComponent(name)}`
