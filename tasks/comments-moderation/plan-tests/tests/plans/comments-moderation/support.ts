import { Comment, type CommentRecord } from '../../../app/Models/Comment.js'
import { CommentReport, type CommentReportRecord } from '../../../app/Models/CommentReport.js'
import { Post, type PostRecord } from '../../../app/Models/Post.js'
import { User, type UserRecord } from '../../../app/Models/User.js'

const createdUserIds: number[] = []
const createdPostIds: number[] = []

export async function makeUser(name: string): Promise<UserRecord> {
  const user = await User.create({
    name,
    email: `${crypto.randomUUID()}@example.test`,
    password: 'plan-test-password',
  })
  createdUserIds.push(user.id)
  return user
}

export async function makePost(author: UserRecord): Promise<PostRecord> {
  const post = await Post.forceCreate({
    title: 'A post',
    excerpt: 'About something',
    body: 'The body of the post.',
    authorId: author.id,
  })
  createdPostIds.push(post.id)
  return post
}

export async function makeComment(post: PostRecord, author: UserRecord, body: string): Promise<CommentRecord> {
  return Comment.forceCreate({ postId: post.id, userId: author.id, body })
}

export async function makeReport(comment: CommentRecord, reporter: UserRecord): Promise<CommentReportRecord> {
  return CommentReport.forceCreate({ commentId: comment.id, userId: reporter.id })
}

// The database assertions match a comment by its body alone, so no comment of
// an earlier test or an aborted run may be left in the table.
export async function clearComments(): Promise<void> {
  for (const report of await CommentReport.all()) {
    await CommentReport.delete({ id: report.id })
  }
  for (const comment of await Comment.all()) {
    await Comment.delete({ id: comment.id })
  }
}

// Posts go before users: posts.author_id has no ON DELETE CASCADE.
export async function removeFixtures(): Promise<void> {
  await clearComments()
  for (const id of createdPostIds.splice(0)) {
    await Post.delete({ id })
  }
  for (const id of createdUserIds.splice(0)) {
    await User.delete({ id })
  }
}
