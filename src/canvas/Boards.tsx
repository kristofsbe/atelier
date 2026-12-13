import type { Board } from "../shared/contract.ts"
import { fileName } from "../shared/paths.ts"
import { FrameView } from "./FrameView.tsx"

/** One row per board, its frames side by side in the server's (file-name) order. */
export const Boards = ({ boards }: { boards: ReadonlyArray<Board> }) => (
  <div className="rows">
    {boards.map((board) => (
      <div key={board.name} className="board">
        <div className="board-name tag">{board.name}</div>
        <div className="row">
          {board.frames.map((frame) => (
            <FrameView key={frame.path} frame={frame} name={frame.agent || fileName(frame.path)} />
          ))}
        </div>
      </div>
    ))}
  </div>
)
