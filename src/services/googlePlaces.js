import { fail } from '../utils/http.js';

const base = 'https://places.googleapis.com/v1/';
const fields = 'id,displayName,formattedAddress,location,attributions';
const areas = ['bus_station','train_station','airport','movie_theater','shopping_mall','hospital','tourist_attraction'];
const identifier = /^[A-Za-z0-9_-]{1,255}$/;
const session = /^[A-Za-z0-9_-]{16,36}$/;

export function placeId(value) {
  if (typeof value !== 'string' || !identifier.test(value)) fail(400,'Invalid Google place ID','INVALID_PLACE');
  return value;
}

function location(value) {
  if (value == null) return undefined;
  const {lat,lng} = value;
  if (!Number.isFinite(lat) || Math.abs(lat)>90 || !Number.isFinite(lng) || Math.abs(lng)>180)
    fail(400,'Invalid search location','INVALID_LOCATION');
  return {latitude:lat,longitude:lng};
}

function circle(value,radius) {
  return value ? {circle:{center:value,radius}} : undefined;
}

function sessionToken(value, optional = false) {
  if (value == null && optional) return undefined;
  if (typeof value !== 'string' || !session.test(value)) fail(400,'Invalid search session','INVALID_SEARCH_SESSION');
  return value;
}

function searchText(value) {
  const query = typeof value === 'string' ? value.trim() : '';
  if (query.length > 160 || !/[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(query))
    fail(400,'Enter at least two letters or digits','INVALID_QUERY');
  return query;
}

function language(value) {
  return value === 'ta' ? 'ta' : 'en';
}

async function provider(path, mask, body, signal) {
  const key = process.env.GOOGLE_PLACES_SERVER_KEY;
  if (!key) fail(503,'Place search is unavailable. You can still select a point on the map.','PLACES_NOT_CONFIGURED');
  let response;
  try {
    response = await fetch(base+path,{
      method:body ? 'POST' : 'GET',
      headers:{'X-Goog-Api-Key':key,'X-Goog-FieldMask':mask,...(body && {'Content-Type':'application/json'})},
      body:body && JSON.stringify(body),
      signal: signal ? AbortSignal.any([signal,AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000)
    });
  } catch {
    fail(503,'Place search timed out or could not connect. Try again or use the map.','PLACES_UNAVAILABLE');
  }
  if (response.status===429) fail(429,'Place search is busy. Wait a moment and retry.','PLACES_QUOTA');
  if (response.status===404) fail(404,'This place is no longer available. Search for it again.','PLACE_NOT_FOUND');
  if (response.status===403) fail(503,'Place search is unavailable. Select a point on the map.','PLACES_UNAVAILABLE');
  if (!response.ok) fail(502,'Place search could not complete. Try again or use the map.','PLACES_UNAVAILABLE');
  try { return await response.json(); }
  catch { fail(502,'Place search returned an unreadable response. Try again.','PLACES_UNAVAILABLE'); }
}

function format(place) {
  if (!place.id || !place.location) return null;
  const point={lat:place.location.latitude,lng:place.location.longitude};
  try { location(point); } catch { return null; }
  return {
    placeId: place.id,
    title: place.displayName?.text || place.formattedAddress || 'Map location',
    address: place.formattedAddress || '',
    point,
    attributions: (place.attributions || []).filter(a=>typeof a.provider==='string').map(a=>({provider:a.provider,providerUri:a.providerUri}))
  };
}

export async function autocomplete(body,signal) {
  const input=searchText(body.query);
  const token=sessionToken(body.sessionToken);
  const bias=location(body.bias);
  const data=await provider('places:autocomplete',
    'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat', {
      input,sessionToken:token,languageCode:language(body.language),regionCode:'IN',
      includedRegionCodes:['in'],
      locationBias:circle(bias,body.broad ? 100000 : 25000)
    },signal);
  return (data.suggestions || []).flatMap(({placePrediction:p})=>p?.placeId ? [{
    placeId:p.placeId,title:p.structuredFormat?.mainText?.text || p.text?.text || 'Map location',
    address:p.structuredFormat?.secondaryText?.text || ''
  }] : []);
}

export async function details(body,signal) {
  const id=placeId(body.placeId);
  const params=new URLSearchParams({languageCode:language(body.language),regionCode:'IN'});
  const token=sessionToken(body.sessionToken,true);
  if (token) params.set('sessionToken',token);
  const place=format(await provider('places/'+encodeURIComponent(id)+'?'+params,fields,null,signal));
  if (!place) fail(422,'This result has no pickup point. Choose another place or pin the map.','PLACE_NO_LOCATION');
  return place;
}

export async function discover(body,signal) {
  const bias=location(body.bias);
  const text=body.query != null;
  if (!text && !bias) fail(400,'Choose a location for nearby search','INVALID_LOCATION');
  const request = text ? {
    textQuery:searchText(body.query),languageCode:language(body.language),regionCode:'IN',
    locationBias:circle(bias,50000),pageSize:6
  } : {
    includedTypes:areas,maxResultCount:6,rankPreference:'POPULARITY',languageCode:language(body.language),
    regionCode:'IN',locationRestriction:circle(bias,8500)
  };
  const data=await provider(text ? 'places:searchText' : 'places:searchNearby',
    fields.split(',').map(name=>'places.'+name).join(','),request,signal);
  return (data.places || []).map(format).filter(Boolean);
}
