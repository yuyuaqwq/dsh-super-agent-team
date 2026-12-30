export class TeamError extends Error {
  constructor(code, message) {
    super(`${code}: ${message}`)
    this.name = 'TeamError'
    this.code = code
  }
}
