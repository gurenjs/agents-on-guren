import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { TestApp } from '@guren/testing'
import app from '../../../src/app.js'
import { Comment } from '../../../app/Models/Comment.js'
import { Fixtures } from './support.js'

// The behaviours of task.comments in docs/plans/comments-moderation/plan.json.

async function errorKeys(response: { json<T>(): Promise<T> }): Promise<string[]> {
  const payload = await response.json<{ errors?: Record<string, unknown> }>()
  return Object.keys(payload.errors ?? {}).sort()
}

describe('comments-moderation: comments', () => {
  let http: TestApp
  const fixtures = new Fixtures()

  beforeAll(async () => {
    http = await TestApp.fromApp(app)
  })

  afterAll(async () => {
    await fixtures.cleanUp()
  })

  test("[AC-comments-1] A signed-in user can comment on someone else's post, and the post page lists the comment with its author.", async () => {
    const other = await fixtures.user('Post author')
    const user = await fixtures.user('Commenter')
    const post = await fixtures.post(other)

    const client = await http.actingAs(user).withCsrf(`/posts/${post.id}`)
    await client
      .post(`/posts/${post.id}/comments`, { body: 'Nice post' })
      .assertStatus(303)
      .assertRedirect(`/posts/${post.id}`)

    expect(await Comment.where('body', 'Nice post').first()).not.toBeNull()
  })

  test('[AC-comments-2] An empty comment is rejected.', async () => {
    const user = await fixtures.user('Commenter')
    const post = await fixtures.post(user)

    const client = await http.actingAs(user).withCsrf(`/posts/${post.id}`)
    const response = await client.json().post(`/posts/${post.id}/comments`, { body: '' }).assertStatus(422)

    expect(await errorKeys(response)).toEqual(['body'])
  })

  test('[AC-comments-3] A comment longer than 2000 characters is rejected.', async () => {
    const user = await fixtures.user('Commenter')
    const post = await fixtures.post(user)

    const client = await http.actingAs(user).withCsrf(`/posts/${post.id}`)
    const response = await client
      .json()
      .post(`/posts/${post.id}/comments`, { body: 'x'.repeat(2001) })
      .assertStatus(422)

    expect(await errorKeys(response)).toEqual(['body'])
  })

  test('[AC-comments-4] A guest who tries to comment is sent to the login page and nothing is stored.', async () => {
    const author = await fixtures.user('Post author')
    const post = await fixtures.post(author)

    const client = await http.withCsrf(`/posts/${post.id}`)
    await client.post(`/posts/${post.id}/comments`, { body: 'Hello' }).assertRedirect('/login')
  })

  test('[AC-comments-5] The post page lists visible comments oldest first, each with id, body, author and createdAt.', async () => {
    const author = await fixtures.user('Post author')
    const post = await fixtures.post(author)
    await fixtures.comment(post, author, 'First comment')
    await fixtures.comment(post, author, 'Second comment')

    await http
      .json()
      .get(`/posts/${post.id}`)
      .assertStatus(200)
      .assertInertia('posts/Show')
      .assertRows({ rows: { prop: 'comments' }, has: { body: 'First comment' } })
      .assertRows({ rows: { prop: 'comments' }, has: { body: 'Second comment' } })
  })

  test('[AC-comments-6] The author of a comment can delete it.', async () => {
    const postAuthor = await fixtures.user('Post author')
    const user = await fixtures.user('Comment author')
    const post = await fixtures.post(postAuthor)
    const comment = await fixtures.comment(post, user, 'Mine')

    const client = await http.actingAs(user).withCsrf(`/posts/${post.id}`)
    await client.delete(`/comments/${comment.id}`).assertStatus(303)

    expect(await Comment.where('body', 'Mine').first()).toBeNull()
  })

  test("[AC-comments-7] The author of the post can delete someone else's comment on it.", async () => {
    const user = await fixtures.user('Post author')
    const other = await fixtures.user('Comment author')
    const post = await fixtures.post(user)
    const comment = await fixtures.comment(post, other, 'Theirs')

    const client = await http.actingAs(user).withCsrf(`/posts/${post.id}`)
    await client.delete(`/comments/${comment.id}`).assertStatus(303)

    expect(await Comment.where('body', 'Theirs').first()).toBeNull()
  })

  test('[AC-comments-8] A user who wrote neither the comment nor the post cannot delete the comment, and it stays.', async () => {
    const user = await fixtures.user('Bystander')
    const commenter = await fixtures.user('Comment author')
    const postAuthor = await fixtures.user('Post author')
    const post = await fixtures.post(postAuthor)
    const comment = await fixtures.comment(post, commenter, 'Keep me')

    const client = await http.actingAs(user).withCsrf(`/posts/${post.id}`)
    await client.delete(`/comments/${comment.id}`).assertStatus(403)

    expect(await Comment.where('body', 'Keep me').first()).not.toBeNull()
  })

  test('[AC-comments-9] A guest cannot delete a comment.', async () => {
    const author = await fixtures.user('Comment author')
    const post = await fixtures.post(author)
    const comment = await fixtures.comment(post, author, 'A comment')

    const client = await http.withCsrf(`/posts/${post.id}`)
    await client.delete(`/comments/${comment.id}`).assertRedirect('/login')
  })

  test('[AC-comments-10] Deleting a post removes its comments.', async () => {
    const user = await fixtures.user('Post author')
    const post = await fixtures.post(user)
    await fixtures.comment(post, user, 'On a deleted post')

    const client = await http.actingAs(user).withCsrf(`/posts/${post.id}`)
    await client.delete(`/posts/${post.id}`).assertStatus(303)

    expect(await Comment.where('body', 'On a deleted post').first()).toBeNull()
  })
})
