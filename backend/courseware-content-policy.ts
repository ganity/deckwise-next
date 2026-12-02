export const contentReviewCodes = ["REFERENCED_OBJECT_MISSING", "FACTUAL_CONTRADICTION"] as const;

export const contentReviewRule = "仅核对讲稿或题干明确指认的对象是否存在、事实是否正确。只有明确指向画面里不存在的对象或陈述与证据直接矛盾，才提交问题，并引用原句、说明具体证据。一组同类对象中可以任选其一；静态图可以配合讲解描述过程，无需画出每个时刻。对象是否分层、是否有动画或聚光、学生能否注意到、表达偏好都不影响内容审核。粗略方位仅在与画面明显矛盾时拦截；比较长短等相对关系须以对应对象为参照，不能把“某对象的三分之一”解释为“全页的三分之一”。没有上述事实错误就提交空 findings。";
