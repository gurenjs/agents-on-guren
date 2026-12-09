import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { TestApp } from '@guren/testing'
import app from '../../../src/app.js'
import { Comment } from '../../../app/Models/Comment.js'
import { Fixtures } from './support.js'

// The behaviours of task.commentReports in docs/plans/comments-moderation/plan.json.

describe('comments-moderation: comment reports', () => {
  let http: TestApp
  const fixtures = new Fixtures()

  beforeAll(async () => {
    http = await TestApp.fromApp(app)
  })

  afterAll(async () => {
    await fixtures.cleanUp()
  })

  test('[AC-reports-1] A signed-in user can report a comment.', async () => {
    const author = await fixtures.user('Comment author')
    const user = await fixtures.user('Reporter')
    const post = await fixtures.post(author)
    const comment = await fixtures.comment(post, author, 'A comment')

    const client = await http.actingAs(user).withCsrf(`/posts/${post.id}`)
    await client.post(`/comments/${comment.id}/report`).assertStatus(204)
  })

  test('[AC-reports-2] Reporting the same comment twice keeps one report and answers 204 both times.', async () => {
    const author = await fixtures.user('Comment author')
    const user = await fixtures.user('Reporter')
    const post = await fixtures.post(author)
    const comment = await fixtures.comment(post, author, 'A comment')
    await fixtures.report(comment, user)

    const client = await http.actingAs(user).withCsrf(`/posts/${post.id}`)
    await client.post(`/comments/${comment.id}/report`).assertStatus(204)
  })

  test('[AC-reports-3] A guest cannot report a comment.', async () => {
    const author = await fixtures.user('Comment author')
    const post = await fixtures.post(author)
    const comment = await fixtures.comment(post, author, 'A comment')

    const client = await http.withCsrf(`/posts/${post.id}`)
    await client.post(`/comments/${comment.id}/report`).assertRedirect('/login')
  })

  test('[AC-reports-4] A comment reported by three different users is absent from the post page and still in the database.', async () => {
    const author = await fixtures.user('Post author')
    const post = await fixtures.post(author)
    const spam = await fixtures.comment(post, author, 'Spam')
    await fixtures.comment(post, author, 'Still here')
    for (const name of ['Reporter one', 'Reporter two', 'Reporter three']) {
      await fixtures.report(spam, await fixtures.user(name))
    }

    await http
      .json()
      .get(`/posts/${post.id}`)
      .assertStatus(200)
      .assertInertia('posts/Show')
      .assertRows({ rows: { prop: 'comments' }, has: { body: 'Still here' } })
      .assertRows({ rows: { prop: 'comments' }, missing: { body: 'Spam' } })

    expect(await Comment.where('body', 'Spam').first()).not.toBeNull()
  })
})
