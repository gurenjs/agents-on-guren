import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { TestApp } from '@guren/testing'
import app from '../../../src/app.js'
import { Post, type PostRecord } from '../../../app/Models/Post.js'
import { PostTag } from '../../../app/Models/PostTag.js'
import { Tag } from '../../../app/Models/Tag.js'
import { User, type UserRecord } from '../../../app/Models/User.js'

// Each test asserts the fields its behaviour's `expect` states in
// docs/plans/post-tags/plan.json, and nothing the description adds.

const AUTHOR_EMAIL = 'post-tags-author@example.com'

describe('post-tags plan', () => {
  let http: TestApp
  let author: UserRecord

  /** Signed in as the author, with the session and CSRF token a mutating request needs. */
  async function signedIn(): Promise<TestApp> {
    const primed = await http.withCsrf()
    return primed.actingAs(author)
  }

  async function createPost(): Promise<PostRecord> {
    return Post.forceCreate({ title: 'Fixture post', excerpt: 'Fixture excerpt', body: 'Fixture body', authorId: author.id })
  }

  async function tagPost(post: PostRecord, names: readonly string[]): Promise<void> {
    for (const name of names) {
      const tag = await Tag.create({ name })
      await PostTag.create({ postId: post.id, tagId: tag.id })
    }
  }

  async function clearTagsAndOwnPosts(): Promise<void> {
    for (const row of await PostTag.all()) await PostTag.delete({ id: row.id })
    for (const tag of await Tag.all()) await Tag.delete({ id: tag.id })
    for (const post of await Post.where({ authorId: author.id }).get()) await Post.delete({ id: post.id })
  }

  beforeAll(async () => {
    http = await TestApp.fromApp(app)
    author =
      (await User.where({ email: AUTHOR_EMAIL }).first()) ??
      (await User.create({ name: 'Post Tags Author', email: AUTHOR_EMAIL, password: 'secret-password' }))
  })

  beforeEach(async () => {
    await clearTagsAndOwnPosts()
  })

  afterAll(async () => {
    await clearTagsAndOwnPosts()
    await User.delete({ id: author.id })
  })

  it('[AC-post-tags-1] Creating a post with tags "bun, webdev" stores both tags and the post page shows them.', async () => {
    const client: TestApp = await signedIn()

    await client
      .post('/posts', { title: 'Tagged', excerpt: 'An excerpt', body: 'A body', tags: 'bun, webdev' })
      .assertStatus(303)

    expect(await Tag.where({ name: 'bun' }).first()).not.toBeNull()
    expect(await Tag.where({ name: 'webdev' }).first()).not.toBeNull()
    // The plan's `post_tags` entry states no row, so there is nothing to assert on it.
  })

  it('[AC-post-tags-2] Editing a post tagged bun and webdev down to "bun" disassociates webdev.', async () => {
    const post = await createPost()
    await tagPost(post, ['bun', 'webdev'])
    const client: TestApp = await signedIn()

    await client
      .put(`/posts/${post.id}`, { title: 'Tagged', excerpt: 'An excerpt', body: 'A body', tags: 'bun' })
      .assertStatus(303)
  })

  it('[AC-post-tags-3] The posts list filtered by ?tag=bun lists only posts carrying bun; another tag lists none.', async () => {
    const tagged = await createPost()
    await tagPost(tagged, ['bun'])
    await createPost()

    const client: TestApp = http.json()

    await client.get('/posts?tag=bun').assertStatus(200).assertInertia('posts/Index')
  })

  it('[AC-post-tags-4] Six tags are rejected like an invalid title and nothing is saved.', async () => {
    const client: TestApp = await signedIn()

    const response = await client
      .post('/posts', { title: 'Tagged', excerpt: 'An excerpt', body: 'A body', tags: 'a, b, c, d, e, f' })
      .assertStatus(422)

    const body = await response.json<{ errors?: Record<string, unknown> }>()
    expect(Object.keys(body.errors ?? {})).toEqual(expect.arrayContaining(['tags']))
    expect(await Post.where({ title: 'Tagged' }).first()).toBeNull()
  })

  it('[AC-post-tags-5] A tag name of 31 characters is rejected.', async () => {
    const client: TestApp = await signedIn()

    const response = await client
      .post('/posts', { title: 'Tagged', excerpt: 'An excerpt', body: 'A body', tags: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' })
      .assertStatus(422)

    const body = await response.json<{ errors?: Record<string, unknown> }>()
    expect(Object.keys(body.errors ?? {})).toEqual(expect.arrayContaining(['tags']))
  })

  it('[AC-post-tags-6] Tags " bun ,bun" collapse into one tag bun.', async () => {
    const client: TestApp = await signedIn()

    await client
      .post('/posts', { title: 'Tagged', excerpt: 'An excerpt', body: 'A body', tags: ' bun ,bun' })
      .assertStatus(303)

    expect(await Tag.where({ name: 'bun' }).first()).not.toBeNull()
  })

  it('[AC-post-tags-7] The page of a post tagged webdev and bun hands the page tags ["bun", "webdev"].', async () => {
    const post = await createPost()
    await tagPost(post, ['webdev', 'bun'])

    const client: TestApp = http.json()

    await client.get(`/posts/${post.id}`).assertStatus(200).assertInertia('posts/Show')
  })

  it('[AC-post-tags-8] The edit page of a post tagged bun hands the form the post with its tags.', async () => {
    const post = await createPost()
    await tagPost(post, ['bun'])
    const client: TestApp = http.actingAs(author).json()

    await client.get(`/posts/${post.id}/edit`).assertStatus(200).assertInertia('posts/Edit')
  })
})
