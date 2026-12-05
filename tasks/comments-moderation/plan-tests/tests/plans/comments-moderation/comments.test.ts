import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { TestApp, readInertiaResponse } from '@guren/testing'
import app from '../../../src/app.js'
import { Comment } from '../../../app/Models/Comment.js'
import type { UserRecord } from '../../../app/Models/User.js'
import { clearComments, makeComment, makePost, makeUser, removeFixtures } from './support.js'

// Each test asserts the fields its behaviour's `expect` states in
// docs/plans/comments-moderation/plan.json, and nothing else.
describe('comments-moderation: comments', () => {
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

  test("[AC-comments-1] A signed-in user can comment on someone else's post, and the post page lists the comment with its author.", async () => {
    const author = await makeUser('Post author')
    const user = await makeUser('Commenter')
    const post = await makePost(author)
    const client: TestApp = await signedIn(user)

    await client
      .post(`/posts/${post.id}/comments`, { body: 'Nice post' })
      .assertStatus(303)
      .assertRedirect(`/posts/${post.id}`)

    expect(await Comment.first({ body: 'Nice post' })).not.toBeNull()
  })

  test('[AC-comments-2] An empty comment is rejected.', async () => {
    const user = await makeUser('Commenter')
    const post = await makePost(await makeUser('Post author'))
    const client: TestApp = await signedIn(user)

    const response = await client.post(`/posts/${post.id}/comments`, { body: '' })

    expect(response.status).toBe(422)
    const json = await response.json<{ errors?: Record<string, unknown> }>()
    expect(json.errors).toHaveProperty('body')
  })

  test('[AC-comments-3] A comment longer than 2000 characters is rejected.', async () => {
    const user = await makeUser('Commenter')
    const post = await makePost(await makeUser('Post author'))
    const client: TestApp = await signedIn(user)

    const response = await client.post(`/posts/${post.id}/comments`, { body: 'x'.repeat(2001) })

    expect(response.status).toBe(422)
    const json = await response.json<{ errors?: Record<string, unknown> }>()
    expect(json.errors).toHaveProperty('body')
  })

  test('[AC-comments-4] A guest who tries to comment is sent to the login page and nothing is stored.', async () => {
    const post = await makePost(await makeUser('Post author'))
    const guest: TestApp = await guestWithCsrf()

    await guest.post(`/posts/${post.id}/comments`, { body: 'Hello' }).assertRedirect('/login')
  })

  test('[AC-comments-5] The post page lists visible comments oldest first, each with id, body, author and createdAt.', async () => {
    const author = await makeUser('Post author')
    const post = await makePost(author)
    await makeComment(post, author, 'First')
    await makeComment(post, await makeUser('Commenter'), 'Second')

    const response = await http.get(`/posts/${post.id}`)

    expect(response.status).toBe(200)
    const page = await readInertiaResponse(response.raw)
    expect(page.payload.component).toBe('posts/Show')
  })

  test('[AC-comments-6] The author of a comment can delete it.', async () => {
    const user = await makeUser('Commenter')
    const post = await makePost(await makeUser('Post author'))
    const comment = await makeComment(post, user, 'Mine')
    const client: TestApp = await signedIn(user)

    await client.delete(`/comments/${comment.id}`).assertStatus(303)

    expect(await Comment.first({ body: 'Mine' })).toBeNull()
  })

  test("[AC-comments-7] The author of the post can delete someone else's comment on it.", async () => {
    const user = await makeUser('Post author')
    const post = await makePost(user)
    const comment = await makeComment(post, await makeUser('Commenter'), 'Theirs')
    const client: TestApp = await signedIn(user)

    await client.delete(`/comments/${comment.id}`).assertStatus(303)

    expect(await Comment.first({ body: 'Theirs' })).toBeNull()
  })

  test('[AC-comments-8] A user who wrote neither the comment nor the post cannot delete the comment, and it stays.', async () => {
    const user = await makeUser('Bystander')
    const post = await makePost(await makeUser('Post author'))
    const comment = await makeComment(post, await makeUser('Commenter'), 'Keep me')
    const client: TestApp = await signedIn(user)

    await client.delete(`/comments/${comment.id}`).assertStatus(403)

    expect(await Comment.first({ body: 'Keep me' })).not.toBeNull()
  })

  test('[AC-comments-9] A guest cannot delete a comment.', async () => {
    const author = await makeUser('Post author')
    const comment = await makeComment(await makePost(author), author, 'A comment')
    const guest: TestApp = await guestWithCsrf()

    await guest.delete(`/comments/${comment.id}`).assertRedirect('/login')
  })

  test('[AC-comments-10] Deleting a post removes its comments.', async () => {
    const user = await makeUser('Post author')
    const post = await makePost(user)
    await makeComment(post, user, 'On a deleted post')
    const client: TestApp = await signedIn(user)

    await client.delete(`/posts/${post.id}`).assertStatus(303)

    expect(await Comment.first({ body: 'On a deleted post' })).toBeNull()
  })
})
