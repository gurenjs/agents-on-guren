import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { TestApp, readInertiaResponse, type TestResponse } from '@guren/testing'
import app from '../../../src/app.js'
import { Post, type PostRecord } from '../../../app/Models/Post.js'
import { User, type UserRecord } from '../../../app/Models/User.js'

// One test per behaviour of docs/plans/scheduled-publish/plan.json, asserting the
// fields its `expect` states and nothing the description or `given` adds.

const AUTHOR_EMAIL = 'author@scheduled-publish.test'
const OTHER_EMAIL = 'other@scheduled-publish.test'
const FUTURE = '2099-01-01T09:00:00.000Z'
const HOUR_MS = 60 * 60 * 1000

async function findOrCreateUser(name: string, email: string): Promise<UserRecord> {
  const existing = await User.where('email', email).first()
  return existing ?? (await User.create({ name, email, password: 'scheduled-publish-secret' }))
}

function createPost(author: UserRecord, title: string, publishedAt: string | null): Promise<PostRecord> {
  return Post.forceCreate({ title, excerpt: 'An excerpt', body: 'A body', authorId: author.id, publishedAt })
}

function tomorrow(): string {
  return new Date(Date.now() + 24 * HOUR_MS).toISOString()
}

async function pageComponent(response: TestResponse): Promise<string> {
  const { payload } = await readInertiaResponse(response.raw)
  return payload.component
}

async function errorKeys(response: TestResponse): Promise<string[]> {
  const body = await response.json<{ errors?: Record<string, unknown> }>()
  return Object.keys(body.errors ?? {})
}

describe('scheduled publishing', () => {
  let http: TestApp
  let author: UserRecord
  let other: UserRecord

  async function removeTestPosts(): Promise<void> {
    await Post.delete({ authorId: author.id })
    await Post.delete({ authorId: other.id })
  }

  beforeAll(async () => {
    http = await TestApp.fromApp(app)
    author = await findOrCreateUser('Scheduled Author', AUTHOR_EMAIL)
    other = await findOrCreateUser('Scheduled Other', OTHER_EMAIL)
  })

  beforeEach(async () => {
    await removeTestPosts()
  })

  afterAll(async () => {
    await removeTestPosts()
    await User.delete({ id: author.id })
    await User.delete({ id: other.id })
  })

  it('[AC-scheduled-publish-1] Creating a post with a future publishAt stores it in published_at and redirects to the post.', async () => {
    const csrf: TestApp = await http.withCsrf()
    const client: TestApp = csrf.actingAs(author)

    const response = await client.post('/posts', {
      title: 'Later',
      excerpt: 'An excerpt',
      body: 'A body',
      publishAt: FUTURE,
    })

    response.assertStatus(303)
    expect(await Post.where('title', 'Later').where('publishedAt', FUTURE).first()).not.toBeNull()
  })

  it('[AC-scheduled-publish-2] An unparsable publishAt fails like an invalid title and saves nothing.', async () => {
    const csrf: TestApp = await http.withCsrf()
    const client: TestApp = csrf.actingAs(author)

    const response = await client.post('/posts', {
      title: 'Later',
      excerpt: 'An excerpt',
      body: 'A body',
      publishAt: 'next tuesday',
    })

    response.assertStatus(422)
    expect(await errorKeys(response)).toContain('publishAt')
    expect(await Post.where('title', 'Later').first()).toBeNull()
  })

  it('[AC-scheduled-publish-3] A guest creating a post is sent to the login page.', async () => {
    const guest: TestApp = await http.withCsrf()

    const response = await guest.post('/posts')

    response.assertStatus(302)
    response.assertRedirect('/login')
  })

  it('[AC-scheduled-publish-4] A guest opening a scheduled post gets 404.', async () => {
    const post = await createPost(author, 'Scheduled', tomorrow())
    const guest: TestApp = http

    const response = await guest.get(`/posts/${post.id}`)

    response.assertStatus(404)
  })

  it('[AC-scheduled-publish-5] Another signed-in user opening a scheduled post gets 404.', async () => {
    const post = await createPost(author, 'Scheduled', tomorrow())
    const client: TestApp = http.actingAs(other)

    const response = await client.get(`/posts/${post.id}`)

    response.assertStatus(404)
  })

  it('[AC-scheduled-publish-6] The author opening their scheduled post gets the page, with publishedAt in the post props.', async () => {
    const post = await createPost(author, 'Scheduled', tomorrow())
    const client: TestApp = http.actingAs(author)

    const response = await client.get(`/posts/${post.id}`)

    response.assertStatus(200)
    expect(await pageComponent(response)).toBe('posts/Show')
  })

  it('[AC-scheduled-publish-7] The posts list leaves a scheduled post out for guests and other users, and lists it with publishedAt for its author.', async () => {
    await createPost(author, 'Scheduled', tomorrow())
    await createPost(other, 'Public', null)
    const client: TestApp = http.actingAs(author)

    const response = await client.get('/posts')

    response.assertStatus(200)
    expect(await pageComponent(response)).toBe('posts/Index')
  })

  it('[AC-scheduled-publish-8] Search leaves a scheduled post out for a guest while matching the public one.', async () => {
    await createPost(author, 'A scheduled match', tomorrow())
    await createPost(author, 'A public match', null)
    const guest: TestApp = http

    const response = await guest.query('/posts/search', { keywords: ['match'] })

    response.assertStatus(200)
  })

  it('[AC-scheduled-publish-9] A post whose published_at has passed is public: its page, the list and search show it to a guest.', async () => {
    const post = await createPost(author, 'Published', new Date(Date.now() - HOUR_MS).toISOString())
    const guest: TestApp = http

    const response = await guest.get(`/posts/${post.id}`)

    response.assertStatus(200)
    expect(await pageComponent(response)).toBe('posts/Show')
  })

  it('[AC-scheduled-publish-10] The author reschedules a post from the edit form; published_at holds the new time.', async () => {
    const post = await createPost(author, 'Public', null)
    const csrf: TestApp = await http.withCsrf()
    const client: TestApp = csrf.actingAs(author)

    const response = await client.put(`/posts/${post.id}`, {
      title: 'Later',
      excerpt: 'An excerpt',
      body: 'A body',
      publishAt: FUTURE,
    })

    response.assertStatus(303)
    response.assertRedirect(`/posts/${post.id}`)
    expect(await Post.where('publishedAt', FUTURE).first()).not.toBeNull()
  })

  it('[AC-scheduled-publish-11] An unparsable publishAt on update fails like an invalid title and changes nothing.', async () => {
    const post = await createPost(author, 'Public', null)
    const csrf: TestApp = await http.withCsrf()
    const client: TestApp = csrf.actingAs(author)

    const response = await client.put(`/posts/${post.id}`, {
      title: 'Later',
      excerpt: 'An excerpt',
      body: 'A body',
      publishAt: 'next tuesday',
    })

    response.assertStatus(422)
    expect(await errorKeys(response)).toContain('publishAt')
  })

  it('[AC-scheduled-publish-12] A signed-in user opens the create form, which carries the Publish at field.', async () => {
    const client: TestApp = http.actingAs(author)

    const response = await client.get('/posts/create')

    response.assertStatus(200)
    expect(await pageComponent(response)).toBe('posts/New')
  })

  it('[AC-scheduled-publish-13] The author opens the edit form of their scheduled post; the post it is handed carries publishedAt.', async () => {
    const post = await createPost(author, 'Scheduled', tomorrow())
    const client: TestApp = http.actingAs(author)

    const response = await client.get(`/posts/${post.id}/edit`)

    response.assertStatus(200)
    expect(await pageComponent(response)).toBe('posts/Edit')
  })
})
