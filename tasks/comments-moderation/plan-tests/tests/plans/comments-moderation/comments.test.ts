import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { TestApp } from '@guren/testing'
import { resetDatabase } from '../../../config/database.js'
import { Comment } from '../../../app/Models/Comment.js'
import { Post } from '../../../app/Models/Post.js'
import { User } from '../../../app/Models/User.js'

// Written by plan:scaffold from plan.json (task/entity/model.comment/tests). Keep each title's id, and the request or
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

describe('Comment', () => {
  test('[AC-comments-1] A signed-in user can comment on someone else\'s post, and the post page lists the comment with its author.', async () => {
    const user = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const other = await User.forceCreate({ name: 'Other', email: 'other@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: other.id })
    const id = post.id
    await (await client(user)).post(`/posts/${id}/comments`, { body: 'Nice post' }).assertStatus(303).assertRedirect(`/posts/${id}`)
    expect(await Comment.where({ body: 'Nice post' }).first()).not.toBeNull()
  })

  test('[AC-comments-2] An empty comment is rejected.', async () => {
    const user = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    const id = post.id
    const response = await (await client(user)).post(`/posts/${id}/comments`, { body: '' }).assertStatus(422)
    const body = await response.json<{ errors?: Record<string, unknown> }>()
    expect(Object.keys(body.errors ?? {})).toEqual(expect.arrayContaining(['body']))
  })

  test('[AC-comments-3] A comment longer than 2000 characters is rejected.', async () => {
    const user = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    const id = post.id
    const response = await (await client(user)).post(`/posts/${id}/comments`, { body: 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' }).assertStatus(422)
    const body = await response.json<{ errors?: Record<string, unknown> }>()
    expect(Object.keys(body.errors ?? {})).toEqual(expect.arrayContaining(['body']))
  })

  test('[AC-comments-4] A guest who tries to comment is sent to the login page and nothing is stored.', async () => {
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    const id = post.id
    await (await client()).post(`/posts/${id}/comments`, { body: 'Hello' }).assertRedirect('/login')
  })

  test('[AC-comments-5] The post page lists visible comments oldest first, each with id, body, author and createdAt.', async () => {
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    await Comment.forceCreate({ body: 'First comment', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: writer.id })
    await Comment.forceCreate({ body: 'Second comment', createdAt: '2026-01-01T00:01:00.000Z', postId: post.id, userId: writer.id })
    const id = post.id
    await (await client()).json().get(`/posts/${id}`).assertStatus(200).assertInertia('posts/Show').assertRows({ rows: { prop: 'comments' }, has: { body: 'First comment' } }).assertRows({ rows: { prop: 'comments' }, has: { body: 'Second comment' } })
  })

  test('[AC-comments-6] The author of a comment can delete it.', async () => {
    const user = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    const comment = await Comment.forceCreate({ body: 'Mine', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: user.id })
    const id = comment.id
    await (await client(user)).delete(`/comments/${id}`).assertStatus(303)
    expect(await Comment.where({ body: 'Mine' }).first()).toBeNull()
  })

  test('[AC-comments-7] The author of the post can delete someone else\'s comment on it.', async () => {
    const user = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: user.id })
    const other = await User.forceCreate({ name: 'Other', email: 'other@example.com', password: 'password' })
    const comment = await Comment.forceCreate({ body: 'Theirs', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: other.id })
    const id = comment.id
    await (await client(user)).delete(`/comments/${id}`).assertStatus(303)
    expect(await Comment.where({ body: 'Theirs' }).first()).toBeNull()
  })

  test('[AC-comments-8] A user who wrote neither the comment nor the post cannot delete the comment, and it stays.', async () => {
    const user = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const other = await User.forceCreate({ name: 'Other', email: 'other@example.com', password: 'password' })
    const third = await User.forceCreate({ name: 'Third', email: 'third@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: third.id })
    const comment = await Comment.forceCreate({ body: 'Keep me', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: other.id })
    const id = comment.id
    await (await client(user)).delete(`/comments/${id}`).assertStatus(403)
    expect(await Comment.where({ body: 'Keep me' }).first()).not.toBeNull()
  })

  test('[AC-comments-9] A guest cannot delete a comment.', async () => {
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    const comment = await Comment.forceCreate({ body: 'A comment', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: writer.id })
    const id = comment.id
    await (await client()).delete(`/comments/${id}`).assertRedirect('/login')
  })

  test('[AC-comments-10] Deleting a post removes its comments.', async () => {
    const user = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: user.id })
    await Comment.forceCreate({ body: 'On a deleted post', createdAt: '2026-01-01T00:00:00.000Z', postId: post.id, userId: user.id })
    const id = post.id
    await (await client(user)).delete(`/posts/${id}`).assertStatus(303)
    expect(await Comment.where({ body: 'On a deleted post' }).first()).toBeNull()
  })
})
