import type { Board, Studio } from "../shared/contract.ts"
import { fileName } from "../shared/paths.ts"
import { FrameView } from "./FrameView.tsx"

/** One row per board, its frames side by side in the server's (file-name) order. */
export const Boards = ({
  boards,
  studio,
}: {
  boards: ReadonlyArray<Board>
  studio: Studio | null
}) => (
  <div className="rows">
    {boards.map((board) => {
      const round = studio?.rounds.find((r) =>
        r.jobs.some((j) => j.outputs.some((p) => p.startsWith(`boards/${board.name}/`))),
      )
      return (
        <div key={board.name} className="board">
          <div className="board-name tag">
            {round
              ? `Round ${round.number} · ${round.focus || (round.motion ? "Motion" : "Mockups")}`
              : board.name}
          </div>
          <div className="row">
            {board.frames.map((frame) => (
              <FrameView
                key={frame.path}
                frame={frame}
                name={
                  round?.jobs.find((j) => j.outputs.includes(frame.path))?.agent ||
                  frame.agent ||
                  fileName(frame.path)
                }
              />
            ))}
          </div>
        </div>
      )
    })}
  </div>
)
