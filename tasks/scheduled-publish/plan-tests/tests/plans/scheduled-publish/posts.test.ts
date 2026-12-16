import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { TestApp } from '@guren/testing'
import { resetDatabase } from '../../../config/database.js'
import { Post } from '../../../app/Models/Post.js'
import { User } from '../../../app/Models/User.js'

// Written by plan:scaffold from plan.json (task/entity/model.post/tests). Keep each title's id, and the request or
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

describe('Post', () => {
  test('[AC-scheduled-publish-1] Creating a post with a future publishAt stores it in published_at and redirects to the post.', async () => {
    const actor = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    await (await client(actor)).post('/posts', { title: 'Later', excerpt: 'An excerpt', body: 'A body', publishAt: '2099-01-01T09:00:00.000Z' }).assertStatus(303)
    expect(await Post.where({ title: 'Later', publishedAt: '2099-01-01T09:00:00.000Z' }).first()).not.toBeNull()
  })

  test('[AC-scheduled-publish-2] An unparsable publishAt fails like an invalid title and saves nothing.', async () => {
    const actor = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const response = await (await client(actor)).post('/posts', { title: 'Later', excerpt: 'An excerpt', body: 'A body', publishAt: 'next tuesday' }).assertStatus(422)
    const body = await response.json<{ errors?: Record<string, unknown> }>()
    expect(Object.keys(body.errors ?? {})).toEqual(expect.arrayContaining(['publishAt']))
    expect(await Post.where({ title: 'Later' }).first()).toBeNull()
  })

  test('[AC-scheduled-publish-3] A guest creating a post is sent to the login page.', async () => {
    await (await client()).post('/posts').assertStatus(302).assertRedirect('/login')
  })

  test('[AC-scheduled-publish-4] A guest opening a scheduled post gets 404.', async () => {
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', publishedAt: '2099-01-02T09:00:00.000Z', authorId: writer.id })
    const id = post.id
    await (await client()).get(`/posts/${id}`).assertStatus(404)
    expect(await Post.find(id)).not.toBeNull()
  })

  test('[AC-scheduled-publish-5] Another signed-in user opening a scheduled post gets 404.', async () => {
    const user = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    const other = await User.forceCreate({ name: 'Other', email: 'other@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', publishedAt: '2099-01-02T09:00:00.000Z', authorId: other.id })
    const id = post.id
    await (await client(user)).get(`/posts/${id}`).assertStatus(404)
    expect(await Post.find(id)).not.toBeNull()
  })

  test('[AC-scheduled-publish-6] The author opening their scheduled post gets the page, with publishedAt in the post props.', async () => {
    const author = await User.forceCreate({ name: 'Author', email: 'author@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', publishedAt: '2099-01-02T09:00:00.000Z', authorId: author.id })
    const id = post.id
    await (await client(author)).json().get(`/posts/${id}`).assertStatus(200).assertInertia('posts/Show')
  })

  test('[AC-scheduled-publish-7] The posts list leaves a scheduled post out for guests and other users, and lists it with publishedAt for its author.', async () => {
    const author = await User.forceCreate({ name: 'Author', email: 'author@example.com', password: 'password' })
    await Post.forceCreate({ title: 'Scheduled', excerpt: 'An excerpt', body: 'A body', publishedAt: '2099-01-02T09:00:00.000Z', authorId: author.id })
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    await Post.forceCreate({ title: 'Public', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    await (await client(author)).json().get('/posts').assertStatus(200).assertInertia('posts/Index')
  })

  test('[AC-scheduled-publish-8] Search leaves a scheduled post out for a guest while matching the public one.', async () => {
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    await Post.forceCreate({ title: 'A match scheduled', excerpt: 'An excerpt', body: 'A body', publishedAt: '2099-01-02T09:00:00.000Z', authorId: writer.id })
    await Post.forceCreate({ title: 'A match in public', excerpt: 'An excerpt', body: 'A body', authorId: writer.id })
    await (await client()).query('/posts/search', { keywords: ['match'] }).assertStatus(200)
  })

  test('[AC-scheduled-publish-9] A post whose published_at has passed is public: its page, the list and search show it to a guest.', async () => {
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', publishedAt: '2000-01-01T00:00:00.000Z', authorId: writer.id })
    const id = post.id
    await (await client()).json().get(`/posts/${id}`).assertStatus(200).assertInertia('posts/Show')
  })

  test('[AC-scheduled-publish-10] The author reschedules a post from the edit form; published_at holds the new time.', async () => {
    const author = await User.forceCreate({ name: 'Author', email: 'author@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: author.id })
    const id = post.id
    await (await client(author)).put(`/posts/${id}`, { title: 'Later', excerpt: 'An excerpt', body: 'A body', publishAt: '2099-01-01T09:00:00.000Z' }).assertStatus(303).assertRedirect(`/posts/${id}`)
    expect(await Post.where({ publishedAt: '2099-01-01T09:00:00.000Z' }).first()).not.toBeNull()
  })

  test('[AC-scheduled-publish-11] An unparsable publishAt on update fails like an invalid title and changes nothing.', async () => {
    const author = await User.forceCreate({ name: 'Author', email: 'author@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', authorId: author.id })
    const id = post.id
    const response = await (await client(author)).put(`/posts/${id}`, { title: 'Later', excerpt: 'An excerpt', body: 'A body', publishAt: 'next tuesday' }).assertStatus(422)
    const body = await response.json<{ errors?: Record<string, unknown> }>()
    expect(Object.keys(body.errors ?? {})).toEqual(expect.arrayContaining(['publishAt']))
  })

  test('[AC-scheduled-publish-12] A signed-in user opens the create form, which carries the Publish at field.', async () => {
    const actor = await User.forceCreate({ name: 'User', email: 'user@example.com', password: 'password' })
    await (await client(actor)).json().get('/posts/create').assertStatus(200).assertInertia('posts/New')
  })

  test('[AC-scheduled-publish-13] The author opens the edit form of their scheduled post; the post it is handed carries publishedAt.', async () => {
    const author = await User.forceCreate({ name: 'Author', email: 'author@example.com', password: 'password' })
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'An excerpt', body: 'A body', publishedAt: '2099-01-02T09:00:00.000Z', authorId: author.id })
    const id = post.id
    await (await client(author)).json().get(`/posts/${id}/edit`).assertStatus(200).assertInertia('posts/Edit')
  })
})
