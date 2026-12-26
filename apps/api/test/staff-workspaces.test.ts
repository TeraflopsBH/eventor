import assert from "node:assert/strict";
import test from "node:test";
import { availableStaffCapabilities, availableStaffWorkspaces } from "../src/staff-workspaces.js";

test('allocation navigation needs both existing operational scopes without event or venue management',()=>{
 for(const scope_kind of ['organization','event']){
  const allocation={permission_code:'allocation.manage',scope_kind},guest={permission_code:'guest.read',scope_kind};
  assert.deepEqual(availableStaffWorkspaces([allocation]),['settings']);
  assert.deepEqual(availableStaffWorkspaces([allocation,guest]),['allocation','event-guests','settings']);
  assert.ok(!availableStaffWorkspaces([allocation,{...guest,scope_kind:'venue'}]).includes('allocation'));
 }
 assert.ok(!availableStaffWorkspaces([{permission_code:'event.manage',scope_kind:'event'}]).includes('allocation'));
});

test('venue navigation requires existing venue authority in an owning scope',()=>{
 for(const permission_code of ['venue.read','venue.manage']){
  for(const scope_kind of ['organization','venue','space'])assert.deepEqual(availableStaffWorkspaces([{permission_code,scope_kind}]),['venues','settings']);
  for(const scope_kind of ['event','booking','task'])assert.deepEqual(availableStaffWorkspaces([{permission_code,scope_kind}]),['settings']);
 }
});

test("event-scoped staff can reach their roster without organization Registry/configuration", () => {
  assert.deepEqual(availableStaffWorkspaces([{permission_code:"guest.manage",scope_kind:"event"}]),["event-guests","settings"]);
});
test("organization settings authority does not imply access to operational modules", () => {
  assert.deepEqual(availableStaffWorkspaces([{permission_code:"organization.manage",scope_kind:"organization"}]),["settings"]);
});
test("delivery and Registry permissions retain their organization scope", () => {
  const permissions=["organization.delivery.manage","guest.registry.manage","booking.manage"];
  assert.deepEqual(availableStaffWorkspaces(permissions.map(permission_code=>({permission_code,scope_kind:"event"}))),["settings"]);
  const available=availableStaffWorkspaces(permissions.map(permission_code=>({permission_code,scope_kind:"organization"})));
  for(const tab of ["guest-registry","delivery","approvals","forms","prices","cancellations","taxes"]) assert.ok(available.includes(tab as typeof available[number]));
  assert.ok(!available.includes("events"));
});

test("collaboration settings hint requires its explicit organization permission",()=>{
  for(const grants of [[],[{permission_code:"organization.manage",scope_kind:"organization"}],[{permission_code:"collaboration.manage",scope_kind:"event"}]])assert.deepEqual(availableStaffCapabilities(grants),{manageCollaboration:false,createEvents:false});
  assert.deepEqual(availableStaffCapabilities([{permission_code:"collaboration.manage",scope_kind:"organization"}]),{manageCollaboration:true,createEvents:false});
});

test("exact-booking management reaches booking changes without organization policies or guest modules",()=>{
 assert.deepEqual(availableStaffWorkspaces([{permission_code:"booking.manage",scope_kind:"booking"}]),["booking-changes","settings"]);
 assert.deepEqual(availableStaffWorkspaces([{permission_code:"booking.manage",scope_kind:"venue"}]),["settings"]);
});

 test("only organization-scoped event management hints at new-event creation",()=>{
  assert.deepEqual(availableStaffCapabilities([{permission_code:"event.manage",scope_kind:"event"}]),{manageCollaboration:false,createEvents:false});
  assert.deepEqual(availableStaffCapabilities([{permission_code:"event.manage",scope_kind:"organization"}]),{manageCollaboration:false,createEvents:true});
 });
