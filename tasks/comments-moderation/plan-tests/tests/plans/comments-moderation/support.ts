import { Comment, type CommentRecord } from '../../../app/Models/Comment.js'
import { CommentReport } from '../../../app/Models/CommentReport.js'
import { Post, type PostRecord } from '../../../app/Models/Post.js'
import { User, type UserRecord } from '../../../app/Models/User.js'

/** The records one test file creates, removed by `cleanUp()` in its `afterAll`. */
export class Fixtures {
  private readonly users: UserRecord[] = []
  private readonly posts: PostRecord[] = []

  async user(name: string): Promise<UserRecord> {
    const user = await User.create({ name, email: `${crypto.randomUUID()}@example.test`, password: 'plan-test-password' })
    this.users.push(user)
    return user
  }

  async post(author: UserRecord): Promise<PostRecord> {
    const post = await Post.forceCreate({ title: 'A post', excerpt: 'About something', body: 'The body.', authorId: author.id })
    this.posts.push(post)
    return post
  }

  async comment(post: PostRecord, author: UserRecord, body: string): Promise<CommentRecord> {
    return Comment.forceCreate({ postId: post.id, userId: author.id, body })
  }

  async report(comment: CommentRecord, reporter: UserRecord): Promise<void> {
    await CommentReport.forceCreate({ commentId: comment.id, userId: reporter.id })
  }

  async cleanUp(): Promise<void> {
    for (const post of this.posts) {
      const comments = (await Comment.where('postId', post.id).get()) as CommentRecord[]
      for (const comment of comments) {
        await CommentReport.delete({ commentId: comment.id })
      }
      await Comment.delete({ postId: post.id })
      await Post.delete({ id: post.id })
    }
    for (const user of this.users) {
      await CommentReport.delete({ userId: user.id })
      await Comment.delete({ userId: user.id })
      await User.delete({ id: user.id })
    }
  }
}
