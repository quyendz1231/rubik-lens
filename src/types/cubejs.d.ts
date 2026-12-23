declare module 'cubejs' {
  class Cube {
    constructor(other?: Cube);
    static initSolver(): void;
    static fromString(str: string): Cube;
    static random(): Cube;
    asString(): string;
    move(alg: string): Cube;
    solve(maxDepth?: number): string;
    isSolved(): boolean;
    clone(): Cube;
  }
  export = Cube;
}
