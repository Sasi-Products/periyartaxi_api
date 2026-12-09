import assert from 'node:assert/strict';
import crypto from 'node:crypto';

export const samplePoint={lat:11.34,lng:77.71};
export const sampleId='integration-place-id';
const providerPlace={
  id:sampleId,displayName:{text:'Synthetic business'},formattedAddress:'Synthetic address',
  location:{latitude:samplePoint.lat,longitude:samplePoint.lng},
  attributions:[{provider:'Synthetic source',providerUri:'https://example.test/'}]
};

export function fakeGooglePlaces(url,options){
  const path=new URL(url);
  assert.equal(options.headers['X-Goog-Api-Key'],'synthetic');
  assert.ok(options.headers['X-Goog-FieldMask'].includes('id') || options.headers['X-Goog-FieldMask'].includes('placeId'));
  if(path.pathname.endsWith('/places:autocomplete')){
    const body=JSON.parse(options.body);
    assert.deepEqual(body.includedRegionCodes,['in']);
    assert.equal(body.regionCode,'IN');
    assert.ok(!body.locationRestriction);
    assert.equal(body.languageCode,/[\u0B80-\u0BFF]/u.test(body.input)?'ta':'en');
    assert.equal(body.sessionToken.length,36);
    assert.deepEqual(body.locationBias.circle.center,providerPlace.location);
    if(body.input==='Trigger fixture quota') return Response.json({}, {status:429});
    return Response.json({suggestions:[{placePrediction:{placeId:sampleId,
      structuredFormat:{mainText:{text:'Synthetic '+body.input},secondaryText:{text:'Synthetic locality'}}}}]});
  }
  if(path.pathname.endsWith('/places:searchNearby')){
    const body=JSON.parse(options.body);
    assert.deepEqual(body.locationRestriction.circle.center,providerPlace.location);
    return Response.json({places:[providerPlace]});
  }
  if(path.pathname.endsWith('/places:searchText')){
    const body=JSON.parse(options.body);
    assert.equal(body.textQuery,'Coimbatore Airport');
    assert.ok(body.locationBias && !body.locationRestriction);
    return Response.json({places:[providerPlace]});
  }
  assert.ok(path.pathname.endsWith('/places/'+sampleId));
  assert.equal(path.searchParams.get('sessionToken')?.length,36);
  return Response.json(providerPlace);
}

export async function verifyPlaces(api,token,otherToken){
  const sessionToken=crypto.randomUUID();
  for(const query of ['Sakthi Cinemas','Erode Bus Stand','Erode Railway Station','Zeon Cinemas','Gobichettipalayam','Salem','Coimbatore Airport','ஈரோடு பேருந்து நிலையம்']){
    const results=await api('places/autocomplete',{token,body:{query,sessionToken,bias:samplePoint,language:/[\u0B80-\u0BFF]/u.test(query)?'ta':'en'}});
    assert.deepEqual(results,[{placeId:sampleId,title:'Synthetic '+query,address:'Synthetic locality'}]);
  }
  const place=await api('places/details',{token,body:{placeId:sampleId,sessionToken}});
  assert.deepEqual(place.point,samplePoint);
  assert.equal(place.attributions[0].provider,'Synthetic source');
  assert.equal((await api('places/discover',{token,body:{bias:samplePoint}}))[0].placeId,sampleId);
  assert.equal((await api('places/discover',{token,body:{query:'Coimbatore Airport',bias:samplePoint}}))[0].placeId,sampleId);
  assert.equal((await api('places/autocomplete',{token,status:429,body:{query:'Trigger fixture quota',bias:samplePoint,sessionToken}})).code,'PLACES_QUOTA');
  for(const body of [{query:'!!!',sessionToken},{query:'Test',sessionToken:'invalid'},{query:'Test',sessionToken,bias:{lat:100,lng:77.71}}])
    await api('places/autocomplete',{token,status:400,body});
  const pin=await api('places',{token,status:201,body:{label:'Home',...samplePoint,address:'customer provided'}});
  const favorite=await api('places',{token,status:201,body:{label:'Cinema',placeId:sampleId,...samplePoint,address:'Provider address discarded'}});
  assert.equal(favorite.address,'');
  assert.equal(favorite.lat,null);
  assert.equal(favorite.lng,null);
  assert.deepEqual((await api('places',{token})).map(f=>f.id),[pin.id]);
  assert.deepEqual((await api('places?includeGoogleIds=true',{token})).map(f=>f.id),[favorite.id,pin.id]);
  assert.deepEqual(await api('places?includeGoogleIds=true',{token:otherToken}),[]);
  await api('places/'+favorite.id,{token:otherToken,status:404,method:'DELETE'});
  await api('places/'+favorite.id,{token,method:'DELETE'});
  console.log('PASS Places API field masks, India bias, English/Tamil queries, details, discovery, quota, favorite retention and user isolation (synthetic provider)');
}
