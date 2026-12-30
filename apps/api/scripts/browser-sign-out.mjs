import assert from 'node:assert/strict';

// The shell clears private views before the server revokes its session. Keep
// that immediate privacy check separate from the committed logout boundary.
// A read authenticated before revocation can correctly be denied with403;
// only a fresh read after the DELETE204 must be rejected at authentication401.
export async function signOutAndWaitForCommit(page,assertPrivateCleared){
 const completed=page.waitForResponse(response=>
  new URL(response.url()).pathname==='/api/auth/session'&&response.request().method()==='DELETE',
  {timeout:15000}).then(response=>({response}),error=>({error}));
 await page.getByRole('button',{name:'Sign out',exact:true}).click();
 await page.locator('form.login-panel').waitFor();
 await assertPrivateCleared();
 const result=await completed;
 if(result.error)throw result.error;
 assert.equal(result.response.status(),204,'Server logout did not commit successfully');
}
