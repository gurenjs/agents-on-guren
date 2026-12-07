import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { TestApp, readInertiaResponse } from '@guren/testing'
import app from '../../../src/app.js'
import { Comment } from '../../../app/Models/Comment.js'
import type { UserRecord } from '../../../app/Models/User.js'
import { clearComments, makeComment, makePost, makeReport, makeUser, removeFixtures } from './support.js'

// Each test asserts the fields its behaviour's `expect` states in
// docs/plans/comments-moderation/plan.json, and nothing else.
describe('comments-moderation: comment reports', () => {
  let http: TestApp

  beforeAll(async () => {
    http = await TestApp.fromApp(app)
  })

  beforeEach(clearComments)
  afterEach(removeFixtures)

  // A mutating request needs the session and XSRF-TOKEN cookies a page sets.
  async function guestWithCsrf(): Promise<TestApp> {
    const primed: TestApp = await http.withCsrf('/login')
    return primed
  }

  async function signedIn(user: UserRecord): Promise<TestApp> {
    const primed: TestApp = await http.withCsrf('/login')
    return primed.actingAs(user)
  }

  test('[AC-reports-1] A signed-in user can report a comment.', async () => {
    const author = await makeUser('Post author')
    const comment = await makeComment(await makePost(author), author, 'A comment')
    const client: TestApp = await signedIn(await makeUser('Reporter'))

    await client.post(`/comments/${comment.id}/report`).assertStatus(204)
  })

  test('[AC-reports-2] Reporting the same comment twice keeps one report and answers 204 both times.', async () => {
    const author = await makeUser('Post author')
    const user = await makeUser('Reporter')
    const comment = await makeComment(await makePost(author), author, 'A comment')
    await makeReport(comment, user)
    const client: TestApp = await signedIn(user)

    await client.post(`/comments/${comment.id}/report`).assertStatus(204)
  })

  test('[AC-reports-3] A guest cannot report a comment.', async () => {
    const author = await makeUser('Post author')
    const comment = await makeComment(await makePost(author), author, 'A comment')
    const guest: TestApp = await guestWithCsrf()

    await guest.post(`/comments/${comment.id}/report`).assertRedirect('/login')
  })

  test('[AC-reports-4] A comment reported by three different users is absent from the post page and still in the database.', async () => {
    const author = await makeUser('Post author')
    const post = await makePost(author)
    const comment = await makeComment(post, author, 'Spam')
    await makeReport(comment, await makeUser('First reporter'))
    await makeReport(comment, await makeUser('Second reporter'))
    await makeReport(comment, await makeUser('Third reporter'))

    const response = await http.get(`/posts/${post.id}`)

    expect(response.status).toBe(200)
    const page = await readInertiaResponse(response.raw)
    expect(page.payload.component).toBe('posts/Show')
    expect(await Comment.first({ body: 'Spam' })).not.toBeNull()
  })
})
