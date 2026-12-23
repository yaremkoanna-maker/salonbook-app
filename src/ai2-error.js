class Ai2Error extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

module.exports = { Ai2Error };
