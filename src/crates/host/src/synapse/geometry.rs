use super::{strip_settings, DesktopPrefs};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{Manager, PhysicalPosition, PhysicalSize, WebviewWindow};
#[derive(Clone, Copy, Deserialize, Serialize)]
pub(crate) struct Point {
    x: i32,
    y: i32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Layout {
    anchor: Point,
    row_left: f64,
    above: bool,
    expanded_left: f64,
}

fn place(
    bounds: [i32; 4],
    scale: f64,
    anchor: Option<Point>,
    count: u32,
    detail: Option<u32>,
    notice: bool,
) -> (PhysicalPosition<i32>, PhysicalSize<u32>, Layout) {
    let px = |v: f64| (v * scale).round() as i32;
    let [left, top, right, bottom] = bounds;
    let expanded = detail.is_some();
    let bar = px(20. + 40. * count.max(1) as f64).min(right - left);
    let row = px(48.).min(bottom - top);
    let clamp = |n: i32, min: i32, max: i32| n.clamp(min, max.max(min));
    let p = anchor.unwrap_or(Point {
        x: right - bar - px(18.),
        y: bottom - row - px(18.),
    });
    let anchor = Point {
        x: clamp(p.x, left, right - bar),
        y: clamp(p.y, top, bottom - row),
    };
    let w = if notice || expanded {
        px(344.).min(right - left)
    } else {
        bar
    };
    let wanted = if notice {
        px(160.)
    } else if expanded {
        px(48. + f64::from(detail.unwrap_or(294).clamp(72, 330)))
    } else {
        row
    };
    let above = anchor.y - top > bottom - anchor.y - row;
    let h = if notice {
        wanted.min(bottom - top)
    } else if expanded {
        wanted.min(
            row + if above {
                anchor.y - top
            } else {
                bottom - anchor.y - row
            },
        )
    } else {
        row
    };
    // Expose the projected offset while collapsed. CSS can pin the bar before
    // WebView2 receives the resize, even at the right edge of a monitor.
    let x = clamp(anchor.x - (w - bar) / 2, left, right - w);
    let wide_x = if expanded {
        x
    } else {
        clamp(anchor.x - (px(344.) - bar) / 2, left, right - px(344.))
    };
    let y = if notice {
        clamp(
            if above {
                anchor.y - h - px(6.)
            } else {
                anchor.y + row + px(6.)
            },
            top,
            bottom - h,
        )
    } else if above {
        anchor.y + row - h
    } else {
        anchor.y
    };
    let pos = PhysicalPosition::new(x, y);
    let size = PhysicalSize::new(w as u32, h as u32);
    (
        pos,
        size,
        Layout {
            anchor,
            row_left: (anchor.x - x) as f64 / scale,
            above,
            expanded_left: (anchor.x - wide_x) as f64 / scale,
        },
    )
}

/// The saved anchor is the collapsed bar's top-left in physical desktop coordinates.
#[tauri::command]
pub(crate) async fn surface_layout(
    window: WebviewWindow,
    anchor: Option<Point>,
    count: u32,
    expanded: bool,
    visible: bool,
    topmost: bool,
    detail_height: Option<u32>,
) -> Result<Option<Layout>, String> {
    let detail = expanded.then_some(detail_height.unwrap_or(294));
    if window.label() == "strip" {
        let state = window.state::<DesktopPrefs>();
        let prefs = state.inner.lock().unwrap_or_else(|e| e.into_inner());
        let (current, anchor, topmost) = strip_settings(&json!(&prefs.1));
        drop(prefs);
        return apply_layout(&window, anchor, current, detail, current > 0, topmost);
    }
    apply_layout(&window, anchor, count, detail, visible, topmost)
}

pub(super) fn apply_layout(
    window: &WebviewWindow,
    anchor: Option<Point>,
    count: u32,
    detail: Option<u32>,
    visible: bool,
    topmost: bool,
) -> Result<Option<Layout>, String> {
    let label = window.label();
    if !matches!(label, "strip" | "notice") {
        return Err("Invalid surface".into());
    }
    let err = |error: tauri::Error| error.to_string();
    if !visible || (label == "strip" && count == 0) {
        super::platform::visibility(window, false).map_err(err)?;
        crate::activity::notify(window.app_handle(), label);
        return Ok(None);
    }
    let monitors = window.available_monitors().map_err(err)?;
    let monitor = anchor
        .and_then(|p| {
            monitors
                .iter()
                .find(|m| {
                    let r = m.work_area();
                    p.x >= r.position.x
                        && p.y >= r.position.y
                        && p.x < r.position.x + r.size.width as i32
                        && p.y < r.position.y + r.size.height as i32
                })
                .cloned()
        })
        .or(window.primary_monitor().map_err(err)?)
        .ok_or("No display")?;
    let r = monitor.work_area();
    let bounds = [
        r.position.x,
        r.position.y,
        r.position.x + r.size.width as i32,
        r.position.y + r.size.height as i32,
    ];
    let (pos, size, layout) = place(
        bounds,
        monitor.scale_factor(),
        anchor,
        count,
        detail,
        label == "notice",
    );
    if window.inner_size().map_err(err)? != size || window.outer_position().map_err(err)? != pos {
        super::platform::place_surface(window, pos, size)?;
    }
    if window.is_always_on_top().map_err(err)? != topmost {
        window.set_always_on_top(topmost).map_err(err)?;
    }
    if !window.is_visible().map_err(err)? {
        super::platform::visibility(window, true).map_err(err)?;
        crate::activity::notify(window.app_handle(), label);
    }
    Ok(Some(layout))
}

/// Tao can post the native move before its drag call returns. Wait for the
/// initiating mouse button to be released before recording the final position.
#[tauri::command]
pub(crate) async fn finish_strip_drag(window: WebviewWindow) -> Result<Point, String> {
    if window.label() != "strip" {
        return Err("Invalid surface".into());
    }
    super::platform::finish_drag().await?;
    let p = window.outer_position().map_err(|e| e.to_string())?;
    Ok(Point { x: p.x, y: p.y })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strip_details_and_notice_fit_offset_work_areas_at_mixed_dpi() {
        for bounds in [
            [-1920, -200, 0, 880],
            [0, 0, 1920, 1040],
            [1920, 65, 2490, 418],
        ] {
            let [left, top, right, bottom] = bounds;
            for scale in [1., 1.25, 1.5, 2.] {
                for x in [left, right - 1, left + 100] {
                    for y in [top, bottom - 1, top + 100] {
                        for count in 1..=4 {
                            let anchor = Some(Point { x, y });
                            let (_, bar, initial) =
                                place(bounds, scale, anchor, count, None, false);
                            assert_eq!(
                                bar.width,
                                ((20. + 40. * count as f64) * scale).round() as u32
                            );
                            for notice in [false, true] {
                                let (pos, size, layout) =
                                    place(bounds, scale, anchor, count, Some(294), notice);
                                assert!(pos.x >= left && pos.y >= top);
                                assert!(
                                    pos.x + size.width as i32 <= right
                                        && pos.y + size.height as i32 <= bottom
                                );
                                if !notice {
                                    assert_eq!(initial.expanded_left, layout.row_left);
                                    assert_eq!(initial.above, layout.above);
                                    assert_eq!(
                                        pos.x + (layout.row_left * scale).round() as i32,
                                        layout.anchor.x
                                    );
                                    assert_eq!(
                                        if layout.above {
                                            pos.y + size.height as i32 - bar.height as i32
                                        } else {
                                            pos.y
                                        },
                                        layout.anchor.y
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
