import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../assets/js/auth.js',import.meta.url),'utf8');
const {createAuthController,migrateLegacyDrafts}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
function storage(values){const s={...values};Object.defineProperties(s,{getItem:{value:k=>Object.hasOwn(s,k)?s[k]:null},setItem:{value:(k,v)=>{s[k]=v;}},removeItem:{value:k=>{delete s[k];}}});return s;}
test('migration preserves conflicts and other accounts',()=>{
 const s=storage({'d:a':'old','d:b':'new','d:uid:u:a':'current','d:uid:v:b':'other'});
 assert.deepEqual(migrateLegacyDrafts(s,'d:','u'),['d:a']);
 assert.equal(s['d:a'],'old');assert.equal(s['d:uid:u:a'],'current');assert.equal(s['d:uid:u:b'],'new');assert.equal(s['d:uid:v:b'],'other');assert.equal(s['d:b'],undefined);
});
test('unverified user rejected and pending sign-out blocked',async()=>{
 let listener,signouts=0,authorized=0;
 const auth={onAuthStateChanged:fn=>{listener=fn;},signOut:async()=>{signouts++;}};
 const c=createAuthController({auth,ownerEmail:'owner@example.test',onLocked:()=>{},onAuthorized:async()=>{authorized++;},beforeSignOut:async()=>false});
 c.start();await listener({uid:'u',email:'owner@example.test',emailVerified:false});assert.equal(c.user,null);
 await listener({uid:'u',email:'owner@example.test',emailVerified:true});assert.equal(authorized,1);
 assert.equal(await c.signOut(),false);assert.equal(signouts,0);
});
