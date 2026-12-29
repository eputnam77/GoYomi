"""Moves the way people of a rank play them, from KataGo's human network.

Started by tools/rank-match.js. Reads one JSON request a line, with "rank" (such
as "5k") and "moves" (such as ["E5", "pass"]), Black first. Answers with the
chance that a player of that rank makes each move: {"id", "chances": {"E5": 0.4}}.

  python tools/human-net.py <KataGo's python folder> <b18c384nbt-humanv0.ckpt>
"""
import datetime
import json
import pickle
import queue
import sys
import threading
import types

sys.path.insert(0, sys.argv[1])

import numpy as np
import torch

from katago.game.board import Board
from katago.game.features import Features
from katago.game.gamestate import GameState
from katago.game.sgfmetadata import SGFMetadata
from katago.train.load_model import load_model_state_dict
from katago.train.model_pytorch import Model

SIZE = 9
COLUMNS = "ABCDEFGHJ"
MOST_AT_ONCE = 32
RULES = {**GameState.RULES_CHINESE, "whiteKomi": 7.0}


# A checkpoint is a pickle, which could run code when opened. Only these may be used.
ALLOWED = {
    ("collections", "OrderedDict"), ("collections", "defaultdict"),
    ("torch._utils", "_rebuild_tensor_v2"), ("torch._utils", "_rebuild_parameter"),
    ("torch", "FloatStorage"), ("torch", "LongStorage"), ("torch", "DoubleStorage"),
    ("torch", "BoolStorage"), ("torch", "IntStorage"), ("torch", "HalfStorage"),
    ("__builtin__", "float"), ("__builtin__", "int"), ("__builtin__", "dict"), ("__builtin__", "set"),
}


class SafeUnpickler(pickle.Unpickler):
    def find_class(self, module: str, name: str):
        if (module, name) not in ALLOWED:
            raise pickle.UnpicklingError(f"{module}.{name} isn't allowed in a network file")
        return super().find_class(module, name)


SAFE_PICKLE = types.SimpleNamespace(__name__="safe_pickle", Unpickler=SafeUnpickler, load=lambda file, **options: SafeUnpickler(file, **options).load())


def load_network(path: str) -> Model:
    state = torch.load(path, map_location="cpu", weights_only=False, pickle_module=SAFE_PICKLE)
    model = Model(state["config"], SIZE)
    model.initialize()
    model.load_state_dict(load_model_state_dict(state))
    model.eval()
    return model


def inverse_rank(rank: str) -> int:
    """KataGo counts ranks down from 9 dan, which is 1."""
    number = int(rank[:-1])
    return 10 - number if rank[-1] == "d" else 9 + number


def profile(rank: str) -> SGFMetadata:
    """The same description as KataGo's own preaz_<rank> profiles."""
    inverse = inverse_rank(rank)
    return SGFMetadata(
        inverseBRank=inverse, inverseWRank=inverse, bIsHuman=True, wIsHuman=True,
        gameRatednessIsUnknown=True, tcIsUnknown=False, tcIsByoYomi=True,
        mainTimeSeconds=1200, periodTimeSeconds=30, byoYomiPeriods=5,
        gameDate=datetime.date(2016, 9, 1), source=SGFMetadata.SOURCE_KGS,
    )


def location(board: Board, name: str) -> int:
    if name == "pass":
        return Board.PASS_LOC
    return board.loc(COLUMNS.index(name[0]), SIZE - int(name[1:]))


def main() -> None:
    torch.set_num_threads(12)
    model = load_network(sys.argv[2])
    features = Features(model.config, SIZE)
    requests: queue.Queue = queue.Queue()

    def read() -> None:
        for line in sys.stdin:
            requests.put(json.loads(line))
        requests.put(None)

    threading.Thread(target=read, daemon=True).start()
    print(json.dumps({"ready": True}), flush=True)
    while True:
        batch = [requests.get()]
        while len(batch) < MOST_AT_ONCE and not requests.empty():
            batch.append(requests.get())
        is_last = None in batch
        batch = [request for request in batch if request is not None]
        if not batch:
            return
        rows = []
        for request in batch:
            state = GameState((SIZE, SIZE), RULES)
            for index, name in enumerate(request["moves"]):
                pla = Board.BLACK if index % 2 == 0 else Board.WHITE
                state.play(pla, location(state.board, name))
            meta = profile(request["rank"]).get_metadata_row(state.board.pla, SIZE * SIZE)
            rows.append((*state.get_input_features(features), meta))
        with torch.no_grad():
            outputs = model(
                torch.tensor(np.concatenate([row[0] for row in rows])),
                torch.tensor(np.concatenate([row[1] for row in rows])),
                input_meta=torch.tensor(np.stack([row[2] for row in rows]), dtype=torch.float32),
            )
            policy = model.postprocess_output(outputs)[0][0][:, 0, :]
            chances = torch.softmax(policy, dim=1).numpy()
        for request, row in zip(batch, chances):
            named = {
                f"{COLUMNS[i % SIZE]}{SIZE - i // SIZE}": float(chance)
                for i, chance in enumerate(row[: SIZE * SIZE]) if chance > 1e-5
            }
            named["pass"] = float(row[SIZE * SIZE])
            print(json.dumps({"id": request["id"], "chances": named}), flush=True)
        if is_last:
            return


if __name__ == "__main__":
    main()
