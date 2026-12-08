export async function withTimeout<T>(promise: PromiseLike<T>, milliseconds: number, message: string): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), milliseconds)
  })
  try {
    return await Promise.race([Promise.resolve(promise), timeout])
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }
}
