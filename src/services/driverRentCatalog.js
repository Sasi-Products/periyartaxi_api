import { fail } from '../utils/http.js';

// Starter catalogue for the Indian market; includes older vehicles still in use.
// Not a statement of current availability, transmission or manufacturer endorsement.
// The customer explicitly selects Manual, Automatic or Luxury independently.
const entries = {
  'Audi': ['A3','A4','A6','Q3','Q5','Q7','Q8'],
  'BMW': ['2 Series','3 Series','5 Series','7 Series','X1','X3','X5','X7','iX'],
  'BYD': ['Atto 3','Seal','Sealion 7' ,'e6'],
  'Citroen': ['C3','C3 Aircross','Basalt','C5 Aircross','eC3'],
  'Datsun': ['GO','GO+','redi-GO'],
  'Ford': ['EcoSport','Endeavour','Figo','Aspire','Freestyle','Fiesta','Ikon'],
  'Honda': ['Amaze','City','Elevate','Jazz','WR-V','BR-V','Civic','CR-V'],
  'Hyundai': ['Grand i10 Nios','i10','i20','Elite i20','Aura','Verna','Venue','Creta','Alcazar','Exter','Santro','Eon','Tucson','Ioniq 5'],
  'Isuzu': ['D-Max','MU-X','V-Cross'],
  'Jaguar': ['XE','XF','F-Pace','I-Pace'],
  'Jeep': ['Compass','Meridian','Wrangler','Grand Cherokee'],
  'Kia': ['Sonet','Seltos','Carens','Carnival','Syros','EV6','EV9'],
  'Land Rover': ['Defender','Discovery','Discovery Sport','Range Rover','Range Rover Sport','Range Rover Evoque','Range Rover Velar'],
  'Lexus': ['ES','NX','RX','LS','LX','LM'],
  'Mahindra': ['Bolero','Bolero Neo','Scorpio','Scorpio N','Scorpio Classic','Thar','Thar Roxx','XUV300','XUV 3XO','XUV500','XUV700','Marazzo','Xylo','TUV300','BE 6','XEV 9e'],
  'Maruti Suzuki': ['Alto','Alto K10','Wagon R','Celerio','S-Presso','Swift','Dzire','Baleno','Fronx','Brezza','Ertiga','XL6','Grand Vitara','Jimny','Ignis','Ciaz','Eeco','Ritz','SX4','Omni','800'],
  'Mercedes-Benz': ['A-Class','C-Class','E-Class','S-Class','GLA','GLB','GLC','GLE','GLS','EQB','EQE','EQS','V-Class'],
  'MG': ['Hector','Hector Plus','Astor','Gloster','Comet EV','ZS EV','Windsor EV'],
  'MINI': ['Cooper','Countryman'],
  'Nissan': ['Magnite','Kicks','Terrano','Sunny','Micra','X-Trail'],
  'Renault': ['Kwid','Triber','Kiger','Duster','Captur','Lodgy'],
  'Skoda': ['Kylaq','Kushaq','Slavia','Octavia','Superb','Kodiaq','Rapid','Fabia','Laura'],
  'Tata': ['Tiago','Tigor','Altroz','Punch','Nexon','Curvv','Harrier','Safari','Indica','Indigo','Sumo','Hexa','Zest','Bolt','Nano','Tiago EV','Punch EV','Nexon EV'],
  'Toyota': ['Glanza','Urban Cruiser','Urban Cruiser Hyryder','Taisor','Innova','Innova Crysta','Innova Hycross','Fortuner','Legender','Rumion','Etios','Etios Liva','Camry','Corolla Altis','Yaris','Hilux','Vellfire','Land Cruiser','Qualis'],
  'Volkswagen': ['Polo','Vento','Virtus','Taigun','Tiguan','Jetta','Passat','Ameo'],
  'Volvo': ['XC40','XC60','XC90','S60','S90','EX40']
};
export const driverRentCatalog = Object.entries(entries).map(([brand,models]) => ({brand, models:[...new Set(models)].sort((a,b)=>a.localeCompare(b))})).sort((a,b)=>a.brand.localeCompare(b.brand));

// Permit "Other" entries and older vehicles, but never silently truncate a selected name.
export function validateDriverRentVehicle(vehicle) {
  if (!vehicle || typeof vehicle !== 'object' || Array.isArray(vehicle) || !['MANUAL','AUTOMATIC','LUXURY'].includes(vehicle.category))
    fail(400,'Choose a valid customer vehicle type');
  for (const field of ['brand','model']) {
    const value=vehicle[field];
    if (typeof value!=='string' || !value.trim() || value.trim().length>90 || /[\u0000-\u001f\u007f]/.test(value))
      fail(400,`Choose or enter a vehicle ${field} (1–90 characters)`);
  }
}
