SELECT DISTINCT g.game_time::date AS game_date, count(*) AS games
FROM public.games g
GROUP BY 1
ORDER BY 1 DESC;
