import { test } from 'node:test';
import assert from 'node:assert/strict';
import { databaseSsl } from '../config/databaseSsl.js';
test('PostgreSQL local en production sans SSL implicite',()=>{
 for(const host of ['localhost','127.0.0.1','::1','/var/run/postgresql']) assert.equal(databaseSsl({DB_HOST:host,NODE_ENV:'production'}),false);
});
test('SSL distant et choix explicites conservés',()=>{
 assert.deepEqual(databaseSsl({DB_HOST:'db.example.com',NODE_ENV:'production'}),{rejectUnauthorized:false});
 assert.deepEqual(databaseSsl({DB_HOST:'localhost',DB_SSL:'true'}),{rejectUnauthorized:false});
 assert.equal(databaseSsl({DB_HOST:'db.example.com',NODE_ENV:'production',DB_SSL:'false'}),false);
});
