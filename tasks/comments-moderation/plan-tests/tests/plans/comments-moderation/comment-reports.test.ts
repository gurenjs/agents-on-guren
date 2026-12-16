import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { TestApp } from '@guren/testing'
import { resetDatabase } from '../../../config/database.js'
import { Comment } from '../../../app/Models/Comment.js'
import { CommentReport } from '../../../app/Models/CommentReport.js'
import { Post } from '../../../app/Models/Post.js'
import { User } from '../../../app/Models/User.js'

// Written by plan:scaffold from plan.json (task/entity/model.commentReport/tests). Keep each title's id, and the request or
// console() call it makes: plan:verify finds a behaviour by its id, and each test fails until its implementation exists.
// Rows are yours to set up and clean up: a row another test left can pass or fail a database expectation.
// Seeds below write fixed values into columns two rows may not share (User.email). Rows stay in the
// database after a run, so a later case or run seeding the same value fails at its insert, before its request:
// reset the test database before each case, or delete those rows yourself. resetDatabase() from config/database.ts
// drops every table and migrates again, so point the tests at a database of their own first (TEST_DATABASE_URL on SQLite).
// The beforeAll below boots the application before any hook or setup of yours runs; open a hook of your
// own with `await ready()`, so a boot that fails is what each test reports rather than a database error.
let booted: Promise<TestApp> | undefined

/** The booted application; once a boot fails, every call rejects with that failure. */
function ready(): Promise<TestApp> {
  booted ??= import('../../../src/app.js')
    .then(({ default: app }) => TestApp.fromApp(app))
    .catch((error: unknown) => {
      throw new Error(`Application boot failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
    })
  return booted
}

/** The application, acting as `actor` when given; primed for CSRF where it is mounted. */
async function client(actor?: object): Promise<TestApp> {
  const http = actor === undefined ? await ready() : (await ready()).actingAs(actor)
  try {
    return await http.withCsrf()
  } catch (error) {
    // For an application with no CSRF middleware, which issues no XSRF-TOKEN; one mounting it with `cookie: false` is not handled.
    if (error instanceof Error && error.message.startsWith('withCsrf(): GET / did not set an XSRF-TOKEN cookie.')) return http
    throw error
  }
}

// A beforeAll that throws fails as one unnamed case, so the failure is printed for plan:verify and kept in
// `booted` for each test to rethrow by name. Bun's hook timeout defaults to 5 s, shorter than some boots.
beforeAll(async () => {
  await ready().catch((error: unknown) => {
    console.error(`error: ${error instanceof Error ? error.message : String(error)}`)
  })
}, 120_000)

// Added by hand: the seeds write the same email in every case, so each case starts from an empty test database.
beforeEach(async () => {
  await ready()
  await resetDatabase()
})

afterAll(async () => {
  await resetDatabase()
})

describe('CommentReport', () => {
  test('[AC-reports-1] A signed-in user can report a comment.', async () => {
    const user = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    const comment = await Comment.forceCreate({ body: 'A comment', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: writer.id })
    const id = comment.id
    await (await client(user)).post(`/comments/${id}/report`).assertStatus(204)
  })

  test('[AC-reports-2] Reporting the same comment twice keeps one report and answers 204 both times.', async () => {
    const user = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    const comment = await Comment.forceCreate({ body: 'A comment', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: writer.id })
    await CommentReport.forceCreate({ createdAt: '2026-01-01T00:00:00.000Z', commentId: comment.id, userId: user.id })
    const id = comment.id
    await (await client(user)).post(`/comments/${id}/report`).assertStatus(204)
  })

  test('[AC-reports-3] A guest cannot report a comment.', async () => {
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    const comment = await Comment.forceCreate({ body: 'A comment', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: writer.id })
    const id = comment.id
    await (await client()).post(`/comments/${id}/report`).assertRedirect('/login')
  })

  test('[AC-reports-4] A comment reported by three different users is absent from the post page and still in the database.', async () => {
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    const spam = await Comment.forceCreate({ body: 'Spam', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: writer.id })
    const first = await User.forceCreate({ name: 'Reporter1', email: 'reporter1@example.com', password: 'password' })
    const second = await User.forceCreate({ name: 'Reporter2', email: 'reporter2@example.com', password: 'password' })
    const third = await User.forceCreate({ name: 'Reporter3', email: 'reporter3@example.com', password: 'password' })
    await CommentReport.forceCreate({ createdAt: '2026-01-01T00:00:00.000Z', commentId: spam.id, userId: first.id })
    await CommentReport.forceCreate({ createdAt: '2026-01-01T00:00:00.000Z', commentId: spam.id, userId: second.id })
    await CommentReport.forceCreate({ createdAt: '2026-01-01T00:00:00.000Z', commentId: spam.id, userId: third.id })
    await Comment.forceCreate({ body: 'Still here', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: writer.id })
    const id = post.id
    await (await client()).json().get(`/posts/${id}`).assertStatus(200).assertInertia('posts/Show').assertRows({ rows: { prop: 'comments' }, has: { body: 'Still here' } }).assertRows({ rows: { prop: 'comments' }, missing: { body: 'Spam' } })
    expect(await Comment.where({ body: 'Spam' }).first()).not.toBeNull()
  })
})
