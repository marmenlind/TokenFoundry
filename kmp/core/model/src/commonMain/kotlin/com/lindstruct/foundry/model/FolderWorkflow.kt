package com.lindstruct.foundry.model

/** An observation is a candidate for review, never a replacement for the working draft. */
data class FolderObservation(
    val projectId: String,
    val destination: String,
    val files: List<Source>? = null,
    val problem: String = "",
)

fun sameSources(left: List<Source>, right: List<Source>): Boolean =
    left.size == right.size &&
        left.associate { it.path to it.text } == right.associate { it.path to it.text }
