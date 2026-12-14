import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fromBufferPromise } from "yauzl";
import { chromium, firefox } from "playwright";

const org = "22222222-2222-4222-8222-222222222222";
const otherOrg = "11111111-1111-4111-8111-111111111111";
const role = "78000000-0000-4000-8000-000000000001";
const baseUrl = process.env.EVENTOR_ACCESS_BROWSER_BASE_URL ?? "http://localhost:4173";
for (const engine of [chromium, firefox]) {
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({ locale: "en", timezoneId: "UTC" });
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    await page.goto(baseUrl);
    await page.getByLabel("Email address").fill("ci-b@example.invalid");
    await page.getByLabel("Password", { exact: true }).fill("CI-only-password-2026");
    await page.getByRole("button", { name: "Sign in securely" }).click();
    const settings = page.getByRole("button", { name: "Settings", exact: true });
    await settings.waitFor();
    const get = (organizationId, resource) => context.request.get(`${baseUrl}/api/organizations/${organizationId}/${resource}`);
    await page.getByRole("button", { name: "Events", exact: true }).click();
    await settings.click();
    const originalProfileResponse = await get(org, "profile");
    assert.equal(originalProfileResponse.status(), 200);
    const originalProfile = (await originalProfileResponse.json()).data;
    const settingsRegion = page.getByRole("region", {name:"Organization settings",exact:true});
    const organizationName = `CI settings ${randomUUID().slice(0,8)}`;
    await settingsRegion.getByLabel("Organization name", {exact:true}).fill(organizationName);
    await settingsRegion.getByLabel("Operating profile", {exact:true}).selectOption("hybrid");
    await settingsRegion.getByLabel("Default time zone", {exact:true}).fill("UTC");
    const profileSaved = page.waitForResponse(item=>item.request().method()==="PATCH" && new URL(item.url()).pathname.endsWith("/profile"));
    await settingsRegion.getByRole("button",{name:"Save organization settings",exact:true}).click();
    const savedProfileResponse = await profileSaved;
    assert.equal(savedProfileResponse.status(),200,await savedProfileResponse.text());
    await page.locator(".account strong").filter({hasText:organizationName}).waitFor();
    await page.getByRole("button",{name:"Events",exact:true}).click();
    await page.getByRole("button",{name:"Create event",exact:true}).click();
    assert.equal(await page.getByLabel("Time zone",{exact:true}).inputValue(),"UTC");
    await settings.click();
    await settingsRegion.getByLabel("Organization name",{exact:true}).fill(originalProfile.name);
    await settingsRegion.getByLabel("Operating profile",{exact:true}).selectOption(originalProfile.operatingProfile);
    await settingsRegion.getByLabel("Default time zone",{exact:true}).fill(originalProfile.defaultTimezone);
    const profileRestored = page.waitForResponse(item=>item.request().method()==="PATCH" && new URL(item.url()).pathname.endsWith("/profile"));
    await settingsRegion.getByRole("button",{name:"Save organization settings",exact:true}).click();
    assert.equal((await profileRestored).status(),200);
    await page.getByRole("button", {name:"Organization access",exact:true}).click();
    const region = page.getByRole("region", { name: "Organization access", exact: true });
    const me = region.getByRole("row").filter({ hasText: "CI User B" });
    await me.getByText("Active", { exact: true }).waitFor();
    const roles = await get(org, "roles");
    assert.equal(roles.status(), 200, await roles.text());
    assert.equal(roles.headers()["cache-control"], "no-store, private");
    const manager = (await roles.json()).data.find((item) => item.roleId === role);
    await region.locator("summary").filter({ hasText: manager.name }).click();
    await region.locator("details").filter({has:page.locator("summary").filter({hasText:manager.name})}).getByText("organization.manage", {exact:true}).waitFor();
    for (const resource of ["roles", "memberships", "permissions"]) {
      assert.equal((await get(otherOrg, resource)).status(), 403);
    }
    const memberSearch = region.getByLabel("Member name", {exact:true});
    await memberSearch.fill("ci access");
    const searchedMembers = page.waitForResponse(item=>item.request().method()==="POST" && new URL(item.url()).pathname.endsWith("/memberships/search"));
    await region.getByRole("button",{name:"Find members",exact:true}).click();
    const searched = await searchedMembers;
    assert.equal(searched.status(),200,await searched.text());
    const found = (await searched.json()).data.members;
    assert.deepEqual(found.map(member=>member.displayName),["CI Access Member"]);
    await me.waitFor({state:"detached"});
    await memberSearch.fill("");
    const resetMembers = page.waitForResponse(item=>item.request().method()==="GET" && new URL(item.url()).pathname.endsWith("/memberships"));
    await region.getByRole("button",{name:"Find members",exact:true}).click();
    assert.equal((await resetMembers).status(),200);
    await me.getByText("Active",{exact:true}).waitFor();
    const memberContext = await browser.newContext();
    const memberPage = await memberContext.newPage();
    await memberPage.goto(baseUrl);
    async function signInMember() {
      return memberPage.evaluate(async () => {
        const response = await fetch("/api/auth/session", {
          method: "POST", headers: {"content-type": "application/json"},
          body: JSON.stringify({
            email: "ci-access-member@example.invalid", organizationSlug: "ci-venue-b", password: "CI-only-password-2026",
          }),
        });
        return response.status;
      });
    }
    assert.equal(await signInMember(), 200);
    assert.equal((await memberContext.request.get(`${baseUrl}/api/me`)).status(), 200);
    const memberRow = region.getByRole("row").filter({hasText:"CI Access Member"});
    await memberRow.getByText("Active",{exact:true}).waitFor();
    page.once("dialog",dialog=>dialog.dismiss());
    await memberRow.getByRole("button",{name:"Suspend access",exact:true}).click();
    await memberRow.getByText("Active",{exact:true}).waitFor();
    page.once("dialog",dialog=>dialog.accept());
    const suspension = page.waitForResponse(item=>item.request().method()==="POST" && new URL(item.url()).pathname.endsWith("/access-state"));
    await memberRow.getByRole("button",{name:"Suspend access",exact:true}).click();
    const suspended = await suspension;
    assert.equal(suspended.status(),200,await suspended.text());
    await memberRow.getByText("Suspended",{exact:true}).waitFor();
    assert.equal((await memberContext.request.get(`${baseUrl}/api/me`)).status(), 401);
    page.once("dialog",dialog=>dialog.accept());
    const restoration = page.waitForResponse(item=>item.request().method()==="POST" && new URL(item.url()).pathname.endsWith("/access-state"));
    await memberRow.getByRole("button",{name:"Restore access",exact:true}).click();
    const restored = await restoration;
    assert.equal(restored.status(),200,await restored.text());
    assert.equal((await memberContext.request.get(`${baseUrl}/api/me`)).status(), 401);
    assert.equal(await signInMember(), 200);
    await memberRow.getByText("Active",{exact:true}).waitFor();

    page.once("dialog",dialog=>dialog.accept());
    const protectedAdmin = page.waitForResponse(item=>item.request().method()==="POST" && new URL(item.url()).pathname.endsWith("/access-state"));
    await me.getByRole("button",{name:"Suspend access",exact:true}).click();
    assert.equal((await protectedAdmin).status(),409);
    await region.getByRole("alert").filter({hasText:"Keep another active organization administrator"}).waitFor();
    await me.getByText("Active",{exact:true}).waitFor();
    const providerContext = await browser.newContext();
    const providerPage = await providerContext.newPage();
    await providerPage.goto(baseUrl);
    const providerLogin = await providerPage.evaluate(async () => {
      const response = await fetch("/api/auth/session", {
        method: "POST", headers: {"content-type": "application/json"},
        body: JSON.stringify({
          email: "ci-a@example.invalid", organizationSlug: "ci-venue-a", password: "CI-only-password-2026",
        }),
      });
      return response.status;
    });
    assert.equal(providerLogin, 200);
    for (const path of [
      `/organizations/${org}/persons`,
      "/events/79000000-0000-4000-8000-000000000090/participations",
    ]) {
      const denied = await providerContext.request.get(`${baseUrl}/api${path}`);
      assert.equal(denied.status(), 403, await denied.text());
      assert.ok(!(await denied.text()).includes("Synthetic private guest"));
    }
    await providerContext.close();
    const code = `CREW-${randomUUID().slice(0, 8)}`;
    const roleName = `Event crew ${code}`;
    await region.getByRole("button", { name: "Create event role preset" }).click();
    await region.getByLabel("Role code").fill(code);
    await region.getByLabel("Role name", {exact:true}).fill(roleName);
    await region.getByLabel("Description", {exact:true}).fill("Synthetic browser role");
    const search = region.getByLabel("Search permissions");
    await search.fill("organization.manage");
    await region.getByText("No matching permissions.", { exact: true }).waitFor();
    await search.fill("guest.notes.read");
    await region.getByRole("checkbox", { name: /guest\.notes\.read/ }).check();
    await search.fill("guest.read");
    await region.getByRole("checkbox", {name:/guest\.read/}).check();
    const saved = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname.endsWith("/roles"));
    await region.getByRole("button", { name: "Save role preset" }).click();
    const response = await saved;
    assert.equal(response.status(), 201, await response.text());
    const { data } = await response.json();
    const createdRole = region.locator("details").filter({ has: page.locator("summary").filter({ hasText: roleName }) });
    await createdRole.locator("summary").click();
    await createdRole.getByText("guest.notes.read", { exact: true }).waitFor();

    const listed = (await (await get(org, "roles")).json()).data.find((item) => item.roleId === data.roleId);
    assert.equal(listed.code, code.toUpperCase());
    assert.deepEqual(listed.permissionCodes, ["guest.notes.read","guest.read"]);
    const members = (await (await get(org, "memberships")).json()).data.members;
    assert.equal(members.flatMap((member) => member.grants).some((grant) => grant.roleId === listed.roleId), false);

    const eventResponse = await get(org,"access-events");
    assert.equal(eventResponse.status(),200,await eventResponse.text());
    const eventId = "79000000-0000-4000-8000-000000000090";
    const selectedEvent = (await eventResponse.json()).data.find(item => item.eventId === eventId);
    assert.ok(selectedEvent, "The synthetic guest-isolation event must be assignable.");
    await memberRow.getByRole("button", { name: "Assign event role", exact: true }).click();
    const form = region.locator("form").filter({ has: page.getByRole("heading", { name: "Assign event role to CI Access Member" }) });
    await form.getByLabel("Role name", {exact:true}).selectOption(data.roleId);
    await form.getByLabel("Event", { exact: true }).selectOption(eventId);
    const assignment = page.waitForResponse((item) => item.request().method() === "POST" && new URL(item.url()).pathname.endsWith("/event-role-grants"));
    await form.getByRole("button", { name: "Grant event access", exact: true }).click();
    const grantResponse = await assignment;
    assert.equal(grantResponse.status(), 201, await grantResponse.text());
    const grant = (await grantResponse.json()).data;
    const memberRoster = await memberContext.request.get(`${baseUrl}/api/events/${eventId}/participations`);
    assert.equal(memberRoster.status(),200,await memberRoster.text());
    const roster = (await memberRoster.json()).data;
    assert.equal(roster.canManage,false);
    assert.deepEqual(roster.people.map(guest=>guest.displayName),["Synthetic private guest"]);
    await memberPage.reload();
    await memberPage.getByRole("button",{name:"Event guests",exact:true}).click();
    await memberPage.getByLabel("Event",{exact:true}).selectOption(eventId);
    await memberPage.getByRole("row").filter({hasText:"Synthetic private guest"}).waitFor();
    assert.equal(await memberPage.getByRole("button",{name:"Edit roster name",exact:true}).count(),0);
    const exportedRoster = memberPage.waitForResponse(item=>item.request().method()==="GET" && new URL(item.url()).pathname.endsWith("/participations/export"));
    const downloadedRoster = memberPage.waitForEvent("download");
    await memberPage.getByRole("button",{name:"Export guest list as CSV",exact:true}).click();
    const exportResponse = await exportedRoster;
    assert.equal(exportResponse.status(),200,await exportResponse.text());
    const exportedPeople = (await exportResponse.json()).data.people;
    assert.equal(exportedPeople[0].participationCode,roster.people[0].participationCode);
    const downloaded = await downloadedRoster;
    const csv = await readFile(await downloaded.path(),"utf8");
    assert.ok(csv.includes("event_display_name,participation_status,category_code,guest_reference"));
    assert.ok(csv.includes(roster.people[0].participationCode));
    const downloadedWorkbook = memberPage.waitForEvent("download");
    await memberPage.getByRole("button",{name:"Export guest list as XLSX",exact:true}).click();
    const workbookDownload = await downloadedWorkbook;
    const workbook = await fromBufferPromise(await readFile(await workbookDownload.path()));
    let workbookXml = "";
    for await (const entry of workbook.eachEntry()) {
      if (!entry.fileName.endsWith(".xml")) continue;
      const stream = await workbook.openReadStreamPromise(entry);
      for await (const chunk of stream) workbookXml += chunk.toString("utf8");
    }
    assert.ok(workbookXml.includes("guest_reference"));
    assert.ok(workbookXml.includes(roster.people[0].participationCode));
    const memberWorkspaces = await memberContext.request.get(`${baseUrl}/api/organizations/${org}/events/guest-lists`);
    assert.equal(memberWorkspaces.status(),200,await memberWorkspaces.text());
    assert.deepEqual((await memberWorkspaces.json()).data.map(item=>item.eventId),[eventId]);
    for (const path of [
      `/organizations/${org}/persons`,
      "/events/79000000-0000-4000-8000-000000000096/participations",
    ]) {
      const denied = await memberContext.request.get(`${baseUrl}/api${path}`);
      assert.equal(denied.status(),403,await denied.text());
    }
    const assigned = memberRow.getByRole("listitem").filter({ hasText: roleName });
    await assigned.getByText(selectedEvent.title, { exact: false }).waitFor();
    const grantRequest = grantResponse.request();
    const grantHeaders = Object.fromEntries(Object.entries(await grantRequest.allHeaders()).filter(([key]) =>
      ["content-type","cookie","origin","idempotency-key","x-csrf-token"].includes(key)));
    const repeated = await context.request.post(grantResponse.url(), { headers: grantHeaders, data: grantRequest.postDataJSON() });
    assert.equal(repeated.status(), 201, await repeated.text());
    assert.equal((await repeated.json()).data.grantId, grant.grantId);
    page.once("dialog", (dialog) => dialog.accept());
    const revocation = page.waitForResponse((item) => item.request().method() === "POST" && new URL(item.url()).pathname.endsWith("/revoke"));
    await assigned.getByRole("button", { name: "Revoke grant", exact: true }).click();
    const revokeResponse = await revocation;
    assert.equal(revokeResponse.status(), 200, await revokeResponse.text());
    assert.equal((await memberContext.request.get(`${baseUrl}/api/events/${eventId}/participations`)).status(),403);
    assert.equal((await memberContext.request.get(`${baseUrl}/api/me`)).status(),200);
    await memberPage.reload();
    await memberPage.locator(".tabs").waitFor();
    assert.equal(await memberPage.getByRole("button",{name:"Event guests",exact:true}).count(),0,"revoked roster access remained in navigation");
    assert.equal(await memberPage.getByText("Synthetic private guest",{exact:true}).count(),0);
    // A chosen expiry is independently saved and never silently renews a current grant.
    await memberRow.getByRole("button", {name:"Assign event role",exact:true}).click();
    await form.getByLabel("Role name", {exact:true}).selectOption(data.roleId);
    await form.getByLabel("Event", {exact:true}).selectOption(eventId);
    await form.getByRole("checkbox", {name:"End access automatically",exact:true}).check();
    const expiryInput=form.getByLabel("Access ends (UTC)",{exact:true});
    await expiryInput.fill("2000-01-01T12:00");
    let prematurePosts=0;
    const countPremature=request=>{if(request.method()==="POST" && new URL(request.url()).pathname.endsWith("/event-role-grants"))prematurePosts++;};
    page.on("request",countPremature);
    await form.getByRole("button",{name:"Grant event access",exact:true}).click();
    await region.getByRole("alert").filter({hasText:"Choose a future end time"}).waitFor();
    page.off("request",countPremature);assert.equal(prematurePosts,0);
    const expiryLocal=new Date(Date.now()+86_400_000).toISOString().slice(0,16);
    const expectedExpiry=new Date(expiryLocal+":00Z").toISOString();
    await expiryInput.fill(expiryLocal);
    if(process.env.EVENTOR_REVIEW_CAPTURE_DIR && engine.name()==='chromium')await page.screenshot({path:`${process.env.EVENTOR_REVIEW_CAPTURE_DIR}/event-role-expiry-form-en.png`,fullPage:true});
    const finiteSaved=page.waitForResponse(item=>item.request().method()==="POST" && new URL(item.url()).pathname.endsWith("/event-role-grants"));
    await form.getByRole("button",{name:"Grant event access",exact:true}).click();
    const finiteResponse=await finiteSaved;assert.equal(finiteResponse.status(),201,await finiteResponse.text());
    const finite=(await finiteResponse.json()).data;
    assert.equal(new Date(finite.expiresAt).toISOString(),expectedExpiry);
    assert.equal(finiteResponse.request().postDataJSON().expiresAt,expectedExpiry);
    await assigned.getByText(/Expires /).waitFor();
    assert.equal((await memberContext.request.get(`${baseUrl}/api/events/${eventId}/participations`)).status(),200);
    const rolePost=(body,key=randomUUID())=>context.request.post(grantResponse.url(),{
      headers:{...grantHeaders,"idempotency-key":key},data:body,
    });
    const finitePayload={roleId:data.roleId,eventId,expiresAt:expectedExpiry};
    const sameFinite=await rolePost(finitePayload);assert.equal(sameFinite.status(),201,await sameFinite.text());
    assert.equal((await sameFinite.json()).data.grantId,finite.grantId);
    const changedLifetime=await rolePost({...finitePayload,expiresAt:null});
    assert.equal(changedLifetime.status(),409,await changedLifetime.text());
    const malformedLifetime=await rolePost({...finitePayload,expiresAt:"not-a-date"});
    assert.equal(malformedLifetime.status(),400,await malformedLifetime.text());
    await page.locator('.locale-picker select').selectOption('bs-BA');
    await page.setViewportSize({width:390,height:844});
    const bosnianAssignment=page.locator('.organization-access').getByRole('row').filter({hasText:'CI Access Member'}).getByRole('listitem').filter({hasText:roleName});
    await bosnianAssignment.getByText(/Ističe /).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),"mobile access form overflow");
    if(process.env.EVENTOR_REVIEW_CAPTURE_DIR && engine.name()==='chromium')await page.screenshot({path:`${process.env.EVENTOR_REVIEW_CAPTURE_DIR}/event-role-expiry-bs-mobile.png`,fullPage:true});
    await page.locator('.locale-picker select').selectOption('en');
    await page.setViewportSize({width:1280,height:720});
    page.once("dialog",dialog=>dialog.accept());
    const finiteRevoke=page.waitForResponse(item=>item.request().method()==="POST" && new URL(item.url()).pathname.endsWith("/revoke"));
    await assigned.getByRole("button",{name:"Revoke grant",exact:true}).click();
    assert.equal((await finiteRevoke).status(),200);
    // Actual server time, with an independent event grant and the same staff session.
    const otherEvent="79000000-0000-4000-8000-000000000096";
    const independentResponse=await rolePost({roleId:data.roleId,eventId:otherEvent,expiresAt:null});
    assert.equal(independentResponse.status(),201,await independentResponse.text());
    const independent=(await independentResponse.json()).data;
    const shortPayload={roleId:data.roleId,eventId,expiresAt:new Date(Date.now()+3000).toISOString()};
    const shortKey=randomUUID();const shortResponse=await rolePost(shortPayload,shortKey);
    assert.equal(shortResponse.status(),201,await shortResponse.text());
    const short=(await shortResponse.json()).data;
    assert.equal((await memberContext.request.get(`${baseUrl}/api/events/${eventId}/participations`)).status(),200);
    await page.waitForTimeout(Math.max(0,Date.parse(shortPayload.expiresAt)-Date.now()+50));
    assert.equal((await memberContext.request.get(`${baseUrl}/api/events/${eventId}/participations`)).status(),403);
    assert.equal((await memberContext.request.get(`${baseUrl}/api/events/${otherEvent}/participations`)).status(),200);
    assert.equal((await memberContext.request.get(`${baseUrl}/api/me`)).status(),200);
    const expiredReceipt=await rolePost(shortPayload,shortKey);
    assert.equal(expiredReceipt.status(),201,await expiredReceipt.text());
    assert.equal((await expiredReceipt.json()).data.grantId,short.grantId);
    assert.equal((await memberContext.request.get(`${baseUrl}/api/events/${eventId}/participations`)).status(),403,"receipt replay renewed expired access");
    const cleanup=await context.request.post(`${grantResponse.url()}/${independent.grantId}/revoke`,{headers:{...Object.fromEntries(Object.entries(grantHeaders).filter(([name])=>name!=="content-type")),"idempotency-key":randomUUID()}});
    assert.equal(cleanup.status(),200,await cleanup.text());
    // Known denial clears private choices; a committed late reply cannot reload an old workspace.
    await memberRow.getByRole("button",{name:"Assign event role",exact:true}).click();
    await form.getByLabel("Role name", {exact:true}).selectOption(data.roleId);await form.getByLabel("Event",{exact:true}).selectOption(eventId);
    const roleUrl='**/api/organizations/'+org+'/memberships/'+members.find(item=>item.displayName==='CI Access Member').membershipId+'/event-role-grants';
    await page.route(roleUrl,route=>route.fulfill({status:403,contentType:'application/json',body:JSON.stringify({code:'FORBIDDEN',message:'Synthetic management revoked'})}),{times:1});
    await form.getByRole('button',{name:'Grant event access',exact:true}).click();await region.getByRole('alert').waitFor();
    assert.equal(await form.count(),0);assert.equal(await region.getByRole('row').count(),0);assert.equal(await region.locator('details').count(),0);
    await region.getByRole('button',{name:'Retry',exact:true}).click();await memberRow.getByText('Active',{exact:true}).waitFor();
    await memberRow.getByRole('button',{name:'Assign event role',exact:true}).click();
    await form.getByLabel('Role name').selectOption(data.roleId);await form.getByLabel('Event',{exact:true}).selectOption(eventId);
    await form.getByRole('checkbox',{name:'End access automatically',exact:true}).check();await form.getByLabel('Access ends (UTC)',{exact:true}).fill(expiryLocal);
    let entered,release,finished,lateGrant;
    const observed=new Promise(resolve=>{entered=resolve;}),gate=new Promise(resolve=>{release=resolve;}),released=new Promise(resolve=>{finished=resolve;});
    await page.route(roleUrl,async route=>{const result=await route.fetch();assert.equal(result.status(),201);lateGrant=(await result.json()).data;entered();await gate;try{await route.fulfill({response:result});}finally{finished();}},{times:1});
    const oldReads=[];const recordOldRead=request=>{if(request.method()==='GET' && new URL(request.url()).pathname.endsWith('/memberships'))oldReads.push(request);};
    page.on('request',recordOldRead);
    await form.getByRole('button',{name:'Grant event access',exact:true}).click();await observed;
    await page.getByRole('button',{name:'Events',exact:true}).click();await page.locator('.organization-access').waitFor({state:'detached'});
    release();await released;await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    page.off('request',recordOldRead);assert.equal(oldReads.length,0,'late assignment read the old member directory');assert.ok(lateGrant.grantId);
    await settings.click();await page.getByRole('button',{name:'Organization access',exact:true}).click();await assigned.getByText(/Expires /).waitFor();
    page.once('dialog',dialog=>dialog.accept());const lateRevoke=page.waitForResponse(item=>item.request().method()==='POST' && new URL(item.url()).pathname.endsWith('/revoke'));
    await assigned.getByRole('button',{name:'Revoke grant',exact:true}).click();assert.equal((await lateRevoke).status(),200);
    await createdRole.locator('summary').click();
    await memberContext.close();
    await region.getByText("Event role grant revoked.", { exact: true }).waitFor();
    assert.equal(await assigned.count(),0);

    page.once("dialog", (dialog) => dialog.accept());
    const retirement = page.waitForResponse((item) => item.request().method() === "POST" && new URL(item.url()).pathname.endsWith("/retire"));
    await createdRole.getByRole("button", { name: "Retire role preset", exact: true }).click();
    const retired = await retirement;
    assert.equal(retired.status(),200,await retired.text());
    await createdRole.getByText("Retired",{exact:true}).waitFor();
    assert.equal(await createdRole.getByRole("button", {name:"Retire role preset",exact:true}).count(),0);
    const assignAgain = memberRow.getByRole("button", { name: "Assign event role", exact: true });
    if (await assignAgain.count()) {
      await assignAgain.click();
      await form.getByLabel("Role name", {exact:true}).waitFor();
      assert.equal(await form.getByLabel("Role name", {exact:true}).getByRole("option", {name:roleName,exact:true}).count(),0);
      await form.getByRole("button", {name:"Cancel",exact:true}).click();
    }
    const retiredRequest = retired.request();
    const retiredHeaders = Object.fromEntries(Object.entries(await retiredRequest.allHeaders()).filter(([key]) =>
      ["content-type","cookie","origin","idempotency-key","x-csrf-token"].includes(key)));
    const replayRetired = await context.request.post(retired.url(), {headers:retiredHeaders});
    assert.equal(replayRetired.status(),200,await replayRetired.text());

    const request = response.request();
    const headers = Object.fromEntries(Object.entries(await request.allHeaders()).filter(([key]) =>
      ["content-type", "cookie", "origin", "idempotency-key", "x-csrf-token"].includes(key)));
    const replay = () => context.request.post(response.url(), { headers, data: request.postDataJSON() });
    const duplicate = await replay();
    assert.equal(duplicate.status(), 201, await duplicate.text());
    assert.deepEqual((await duplicate.json()).data, data);
    console.log(`PASS ${engine.name()} organization access and organizer/provider guest isolation`);
  } finally {
    await browser.close();
  }
}
