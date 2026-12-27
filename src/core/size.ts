/** 猫の体の寸法（m）。動き・跳躍・目の位置が、同じ値を使う。 */

/** 胴の半径。当たり判定は、この半径の球を CAP_H だけ縦に伸ばしたカプセルで行う。 */
export const BODY_R = 0.105
export const CAP_H = 0.1
/** 足もとから目までの高さ。 */
export const EYE = 0.255
/** 跳ばずにまたげる段差。 */
export const STEP_UP = 0.2
/** 着地する所に体が収まるかを調べるときの、下の球の中心の高さ。歩くとき（STEP_UP + BODY_R）より 5 mm だけ高い。 */
export const FIT_H = 0.31
