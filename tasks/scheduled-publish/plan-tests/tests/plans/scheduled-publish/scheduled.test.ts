import { afterAll, beforeAll, beforeEach, describe, test } from 'bun:test'
import { TestApp, type TestConsoleKernel } from '@guren/testing'
import { resetDatabase } from '../../../config/database.js'
import { Post } from '../../../app/Models/Post.js'
import { User } from '../../../app/Models/User.js'

// Written by plan:scaffold from plan.json (task/story/task.scheduled-list/tests). Keep each title's id, and the request or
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

/** The console kernel, imported once the application has booted, so a boot that fails is what each test reports. */
async function consoleKernel(): Promise<TestConsoleKernel> {
  await ready()
  const { kernel } = await import('../../../src/console.js')
  return kernel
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

describe('ScheduledPostsCommand', () => {
  test('[AC-scheduled-publish-14] posts:scheduled prints the scheduled posts soonest first, ties broken by id.', async () => {
    const writer = await User.forceCreate({ name: 'Writer', email: 'writer@example.com', password: 'password' })
    await Post.forceCreate({ title: 'Later', excerpt: 'An excerpt', body: 'A body', publishedAt: '2099-01-03T09:00:00.000Z', authorId: writer.id })
    await Post.forceCreate({ title: 'Sooner first', excerpt: 'An excerpt', body: 'A body', publishedAt: '2099-01-02T09:00:00.000Z', authorId: writer.id })
    await Post.forceCreate({ title: 'Sooner second', excerpt: 'An excerpt', body: 'A body', publishedAt: '2099-01-02T09:00:00.000Z', authorId: writer.id })
    const kernel = await consoleKernel()
    const result = await (await ready()).console(kernel, 'posts:scheduled')
    result.assertExitCode(0).assertOrdered({ rows: { lines: { separator: 'tab', fields: ['id', 'title', 'publishedAt'] } }, by: [{ key: 'publishedAt', direction: 'asc' }, { key: 'id', direction: 'asc', as: 'number' }] })
  })
})
