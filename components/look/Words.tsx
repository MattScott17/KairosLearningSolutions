import { Fragment } from "react";
import styles from "./look.module.css";

/** Big type whose words slide up into place one after another. It stays plain, selectable text. */
export function Words({ text, start = 0 }: { text: string; start?: number }) {
  return text.split(" ").map((word, i) => (
    <Fragment key={i}>
      {i > 0 && " "}
      <span className={styles.word} style={{ "--i": start + i } as React.CSSProperties}>
        <span>{word}</span>
      </span>
    </Fragment>
  ));
}
