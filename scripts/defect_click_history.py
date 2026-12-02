"""Defect SPIDER click history; same four-column order as l0_spider defect_click_history.py."""
import json
import sys
from datetime import datetime
from clicked_category_history import load_db_info, write_json


def save_history(payload, connect):
    info = load_db_info()
    prc_group = payload["prcGroup"].strip()
    prc_group = "all" if prc_group.upper() == "ALL" else prc_group[:20]
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    with connect(host=info["DB_HOST"], user=info["DB_USER"],
                 password=info["DB_PASSWORD"], db=info["DB_NAME"],
                 port=info["DB_PORT"], charset="utf8") as connection:
        with connection.cursor() as cursor:
            affected_rows = cursor.execute(
                "INSERT INTO `clicked_history_defect` VALUES (%s, %s, %s, %s)",
                (payload["lineName"], prc_group, now, payload["knoxId"]),
            )
            if affected_rows < 1:
                raise RuntimeError("No history row inserted")
        connection.commit()
    return {"ok": True, "affectedRows": affected_rows}


if __name__ == "__main__":
    try:
        import pymysql
        write_json(save_history(json.loads(sys.stdin.read()), pymysql.connect))
    except Exception:
        write_json({"ok": False, "error": "Unable to save Defect click history."})
